// electron/services/ssh/scripts/expectEngine.js
//
// 终端登录脚本 / Expect 引擎（BioSlurm 1.2.0）
// ============================================================================
// 一个纯 Node 状态机，用于“菜单型堡垒机 / 登录提示自动化”（Xshell 登录脚本的替代）。
//
// 设计约束：
//   - 不 import electron，不直接操作 PTY / socket / 定时器之外的运行时资源；
//   - 不新增任何第三方依赖（仅使用 Node 内置 node:buffer、node:string_decoder）；
//   - 引擎自身不写任何日志，绝不把 send 内容或终端输出打印、上报到控制台；
//     onSend / onTimeout / getBuffer 会把敏感内容交给调用方，由调用方决定如何处理。
//
// 典型用法：
//   import { createExpectEngine } from './expectEngine.js';
//
//   const engine = createExpectEngine({
//       steps: [
//           { name: 'wait-login', expect: 'login:', send: 'alice\r' },
//           { name: 'wait-password', expect: /password:\s*$/i, send: 'secret\r' },
//           { name: 'wait-menu', expect: /(?:请选择|Select)[^\n]*[:：]/, send: '2\r' },
//           { name: 'wait-shell', expect: /[$#]\s*$/ },
//       ],
//       onSend: (text, step, info) => pty.write(text),
//       onDone: (info) => { /* 登录脚本执行完毕 */ },
//       onTimeout: (info) => { /* info.stepIndex / info.step / info.buffer / info.kind */ },
//       onError: (info) => { /* info.code / info.message / info.stepIndex */ },
//       timeoutMs: 15000,          // 每个等待步骤的默认超时
//       overallTimeoutMs: 60000,   // 整个脚本的总超时（0 = 不限制）
//       maxBufferBytes: 64 * 1024,
//       maxBufferChars: 64 * 1024,
//       stripAnsi: true,
//   });
//   pty.onData((data) => engine.feed(data));
//   // 需要重启脚本时：
//   engine.reset(); engine.start();
//   // 会话结束时：
//   engine.dispose();
//
// ============================================================================
// 步骤（step）语义
// ============================================================================
// steps 是按顺序执行的线性列表；当前步骤完成后自动推进到下一个。
//
//   expect          string | RegExp | '' | null | undefined
//                   - 非空字符串：在“当前待匹配缓冲区”中做子串匹配；
//                     默认不区分大小写（caseSensitive: false 时忽略大小写）。
//                   - 正则：支持字符串 + isRegex: true，或直接传 RegExp。
//                     RegExp 会被克隆，每次尝试匹配前把 lastIndex 归零，
//                     不会修改调用方传入的 RegExp（避免 /g、/y 的 lastIndex 问题）。
//                   - 空字符串 / null / undefined：立即步骤，不等待任何输出，
//                     一旦成为当前步骤就（可选延迟 delayMs 后）执行 send 并推进。
//                     “等待任意输入”请用 expect: /[\s\S]+/（至少 1 个可见字符，见下方说明）。
//   send            string | undefined | null
//                   匹配成功后要交给 onSend 的字符串（原样发送，不自动追加 \r\n）。
//                   undefined / null / '' 表示本步骤只等待、不发送，不调用 onSend。
//                   send 只在匹配成功后触发一次；超时、reset、dispose 都不会触发它。
//   isRegex         boolean（仅当 expect 为字符串时生效）
//                   true 时把 expect 当作正则源码编译；false/省略时按字面量匹配
//                   （字面量中的 . * [ ] ( ) 等会被转义）。
//   caseSensitive   boolean | undefined
//                   - 字符串 expect（含 isRegex: true）：省略/false 时默认忽略大小写；
//                     true 时严格区分大小写。
//                   - RegExp expect：省略时保留正则自身的 i 标志；
//                     显式 true 会移除 i，显式 false 会补上 i。
//   timeoutMs       number | undefined
//                   本步骤“等待匹配”的超时毫秒数。省略时继承顶层 timeoutMs。
//                   0 或 Infinity 表示本步骤不设超时。超过 2^31-1 会被钳制。
//                   每次等待重新计时（repeat 的每一轮、步骤推进后的下一次等待都重新计时），
//                   且 feed 数据不会重置计时器（持续输出也不会阻止超时）。
//                   立即步骤不适用步骤超时；delayMs 等待期间步骤超时已停止计时。
//   delayMs         number（默认 0）
//                   - 匹配成功（或立即步骤开始）后，延迟 delayMs 毫秒再调用 onSend 并推进；
//                     delayMs 只延迟发送/推进，不延迟输出累积，期间 feed 的数据会留在缓冲区，
//                     发送完成后由后续步骤继续匹配。
//                   - expect 为空且 send 也省略时，就得到一个“纯延迟步”（sleep）。
//                   - 延迟期间若整体超时 / reset / dispose，定时器会被清理，onSend 不会触发。
//   name            string（可选，仅用于回调/诊断信息中的 stepName）
//   repeat          number | true | false（默认 1）
//                   本步骤总共执行的轮数（不是“额外重复的次数”）。
//                   - 1 / false / 省略：执行一次后推进（默认）；
//                   - N（≥1 的整数）：匹配并发送 N 轮后推进；
//                   - true / Infinity：无限重复，永不推进到后续步骤（只推荐放在最后一步；
//                     需要结束时用 reset/dispose/超时，onDone 不会触发）。
//                   有发送的重复步骤在每一轮匹配后都会立即消费到该次匹配末尾，再等待下一次匹配。
//   once            boolean（可选）
//                   repeat = 1 的显式写法，用于表达“只执行一次”的意图；
//                   与 repeat > 1 或 repeat: true 同时出现视为配置错误（INVALID_REPEAT）。
//
// 立即步骤与“任意输入”补充：
//   - { expect: '', send: 'alice\r' }             启动后（或成为当前步骤后）立即发送；
//   - { expect: '', send: 'alice\r', delayMs: 300 } 延迟 300ms 再发送；
//   - { expect: '', delayMs: 500 }                 纯延迟 500ms 后推进（不调用 onSend）；
//   - { expect: /[\s\S]+/, send: 'x' }             等到至少 1 个字符输出后再发送；
//   - 注意 JS 正则语义：/.*/、/a*/、/^/ 等可以匹配空串，在空缓冲区上会立即匹配。
//     若希望“至少等到一些输出”，请使用 /[\s\S]+/ 或 /(?=.)/s，不要用 /.*/。
//
// 匹配与缓冲区消费：
//   - 引擎维护“待匹配缓冲区”（pending buffer），只保存尚未被消费的可见输出。
//   - 一个步骤匹配成功时，会消费掉缓冲区从开头到该次匹配末尾（matchIndex + match[0].length）
//     的全部内容；匹配之后的剩余输出留给后续步骤继续匹配。
//   - 因此一次 feed 中可以连续触发多个步骤；跨 chunk 的输出会累积后再匹配。
//   - 立即步骤不消费缓冲区。
//   - 零宽匹配（match[0] === ''）：非重复步骤允许（直接发送并推进）；
//     若同一轮之后还需要继续重复（重复步骤且后面仍有轮次），继续重复会死循环，
//     因此会以 ZERO_LENGTH_REPEAT 错误终止（此时不触发 onSend）。
//
// ============================================================================
// ANSI 与 UTF-8
// ============================================================================
//   - stripAnsi 默认 true：在累积到缓冲区之前，用流式状态机剥离 ANSI 转义序列
//     （CSI、OSC、DCS/SOS/PM/APC、字符集选择等两字节/带中间字节的 ESC 序列，以及 C1 形式），
//     转义序列即使被拆到多个 chunk（甚至在 ESC 中间断开）也能正确剥离，不会切断期望字符串。
//   - stripAnsi: false：保留原始转义序列，expect 可以写 /\x1b\[31m/ 或字面量 ESC 文本。
//   - 只剥离转义序列；\r、\n、\t、退格、独立 BEL 等普通控制字符原样保留（不做终端仿真）。
//     过长的转义序列（默认超过 4096 字符）会被放弃并回到普通文本状态，避免状态机卡死。
//   - Buffer / Uint8Array 输入使用 StringDecoder 流式解码 UTF-8，
//     多字节字符（中文、emoji）被拆到多个 chunk 也能正确拼回；feed 也接受 string。
//   - 不完整的尾部转义序列会被挂起等待下一个 chunk；reset/dispose 时丢弃。
//
// ============================================================================
// 缓冲区上限与溢出策略
// ============================================================================
//   - maxBufferBytes：待匹配缓冲区的 UTF-8 字节数上限，默认 64 KiB；0 或 Infinity 关闭该限制。
//   - maxBufferChars：待匹配缓冲区的 JS 字符串长度（UTF-16 code unit）上限，默认 64 KiB；
//     0 或 Infinity 关闭该限制。
//   - 两个限制同时生效，先触发者为准；按“可见文本”（ANSI 剥离之后）计量。
//   - overflowPolicy 默认 'truncate'：从头部丢弃最旧内容、保留最新尾部（新提示符通常在末尾），
//     丢弃时不会留下半个代理对；截断发生在匹配之前，并会调用可选 onOverflow(info)（无内容）。
//   - overflowPolicy: 'error'：不截断，直接以 BUFFER_OVERFLOW 错误终止（触发 onError，
//     不匹配本 chunk，不保留超限内容，不触发 onSend/onTimeout）。
//   - 任何情况下缓冲区都不会随 chunk 数量无限增长；默认 64 KiB 上限下内存有界。
//
// ============================================================================
// 超时
// ============================================================================
//   - 顶层 timeoutMs：每个等待步骤的默认超时，默认 30000ms；0 或 Infinity 表示默认不超时。
//   - step.timeoutMs：覆盖本步骤的等待超时；0/Infinity 表示本步骤不超时。
//   - overallTimeoutMs：从 start() 到完成（onDone）的整体超时，默认 0（不限制）。
//   - 步骤超时在“开始等待某一步的输出”时启动，匹配成功时清除；每次等待重新开始计时。
//   - 整体超时在 start() 时启动，完成、任何超时、错误、reset、dispose 时清除。
//   - feed 不会重置/延长任何超时计时器。
//   - 触发时：停止全部定时器、取消待执行的延迟发送、进入终态 timed_out（后续 feed 被忽略），
//     并调用一次 onTimeout({ stepIndex, step, stepName, buffer, kind, timeoutMs, elapsedMs })。
//     kind 为 'step' 或 'overall'；buffer 是超时时刻的待匹配可见缓冲区（已按上限截断）。
//   - 超时是终态：需要重试请 reset() 后重新 start()/feed()。
//
// ============================================================================
// 生命周期与回调
// ============================================================================
//   状态：'idle' | 'running' | 'done' | 'timed_out' | 'error' | 'disposed'。
//   - autoStart 默认 true：createExpectEngine 内部立即 start()。
//     注意：如果开头是立即步骤，onSend（以及空 steps 时的 onDone）会在 create 期间同步触发；
//     若回调需要引用 engine 变量，请传 autoStart: false，创建后再调用 engine.start()
//     （或直接 feed，feed 在 idle 时会自动 start）。
//   - start()：仅 idle 可启动；返回 true 表示已启动（即使随即同步完成），
//     未启动、配置错误或同步执行失败（如立即步骤的 onSend 抛错）返回 false。
//     重复调用不会重复发送。可在回调内调用，此时会排队到当前回调栈退出后启动。
//   - feed(data)：接收 string / Buffer / Uint8Array；若引擎 idle 会先自动 start()。
//     返回 true 表示该 chunk 被接受处理；terminal/disposed/配置失败/缓冲区溢出错误时返回 false。
//   - reset({ autoStart? } = {})：清理定时器/缓冲区/步骤进度，回到 idle，可重新启动；
//     默认不自动启动，传 { autoStart: true } 可立即重跑；dispose 之后 reset 无效。
//   - dispose()：终态且不可复用；清理全部定时器、延迟发送、缓冲区、解码器/ANSI 状态并释放回调引用。
//     之后 feed() 返回 false，start() 返回 false，reset() 无效果。
//
//   前文未特别说明时，字段值 null 与 undefined 均视同“未提供/省略”。
//   回调（全部由引擎捕获异常，不会向调用方/Pty 事件循环抛出）：
//   - onSend(sendString, step, info)
//       step 为调用方传入的原始步骤对象（只读，请勿修改）；info = {
//         stepIndex, stepName, execution（1-based 轮次）, match（匹配文本或 null）,
//         matchIndex（或 -1）, captures（正则捕获组数组，字面量为 []；立即步骤为 null） }。
//       仅当步骤有非空 send 时调用；每个步骤每轮最多调用一次。
//   - onDone({ steps, sends, elapsedMs })：全部步骤完成时调用一次；
//     sends 为成功调用 onSend 的次数（onSend 抛错的那次不计入）。
//   - onTimeout({ stepIndex, step, stepName, buffer, kind, timeoutMs, elapsedMs })。
//   - onError({ code, message, stepIndex, step, stepName, error?, ... })：
//       步骤/运行时错误统一走这里（不会 throw）；未提供 onError 时仍会记录 engine.lastError，
//       并把状态置为 error/保持终态。错误 payload 不会额外附带 send 字符串或终端输出；
//       其中 step 是调用方传入的原始步骤对象（可能含 send 配置，见下方敏感数据说明）。
//   - onOverflow({ droppedChars, droppedBytes, bufferChars, bufferBytes, maxBufferChars,
//                  maxBufferBytes, stepIndex, stepName })：截断策略下发生截断时调用（无内容）；
//     droppedChars/bufferChars 为 UTF-16 code unit 数，droppedBytes/bufferBytes 为 UTF-8 字节数。
//   - onSend 抛错：以 ON_SEND_ERROR 终止（状态 error），不推进当前步骤，不再触发后续 onSend/onDone。
//     onDone/onTimeout 回调抛错：状态保持终态，并通过 onError 报告 ON_DONE_ERROR / ON_TIMEOUT_ERROR。
//     onError 自身抛错会被吞掉并记录在 lastError.handlerError，避免定时器回调造成进程崩溃。
//
// 错误 code 一览：
//   INVALID_STEP / INVALID_EXPECT / INVALID_PATTERN / INVALID_SEND / INVALID_REPEAT /
//   INVALID_DELAY / INVALID_TIMEOUT / MISSING_ON_SEND / ZERO_LENGTH_REPEAT /
//   BUFFER_OVERFLOW / ON_SEND_ERROR / ON_DONE_ERROR / ON_TIMEOUT_ERROR / ON_OVERFLOW_ERROR /
//   PATTERN_ERROR
//   配置类错误（步骤级）在 start() 时统一校验（先全部校验再执行任何步骤），
//   以保证错误配置不会产生“前面步骤已发送、后面步骤才报错”的半执行状态。
//   工厂参数本身误用（steps 非数组、回调非函数、选项类型/范围错误）会同步抛出 TypeError/RangeError。
//
// ============================================================================
// 已知限制（有意保持“最小可用状态机”）
// ============================================================================
//   - 线性步骤，不支持嵌套、条件分支、循环跳转、并行等待或“匹配多个分支取其一”；
//     需要分支时可在 onSend/onTimeout 中根据当前状态重建/重置引擎，或等待后续扩展。
//   - repeat 只能原样重复当前步骤；没有“循环体”或回跳。
//   - 不做终端仿真：不认识光标移动、退格擦除、\r 覆盖、全屏刷新、宽字符列宽等；
//     ANSI 剥离只删除转义序列，不等价于终端屏幕上的最终文本。
//     （例如带 \r 的进度条、用光标序列重绘的菜单可能无法按屏幕显示文本匹配。）
//   - 匹配基于尚未消费的缓冲区；若关键提示符之前有超过缓冲区上限的输出，旧内容会被截断。
//   - 正则回溯性能未做限制（灾难性回溯的正则可能阻塞事件循环）；
//     零宽重复已防护，但超长/失控的正则本身不属于本引擎能完全兜底的范围。
//   - send 仅支持字符串；不支持动态 send 函数、按键事件、二进制/原始字节发送。
//   - 不持久化任何状态，不记录/上报终端输出或 send 内容；敏感内容只存在于内存缓冲区和
//     传给调用方的回调参数中（onTimeout.buffer / getBuffer() 属于敏感数据，请勿写日志）。
//   - onSend / onTimeout / onError 的 step 参数是调用方传入的原始步骤对象（可能包含 send 配置）；
//     引擎不会把它写进日志，但调用方若整体记录 payload，请自行脱敏。
//   - 引擎不读取 stdin，不感知 PTY 连接状态；连接断开请由调用方 dispose()。
//
// 扩展建议（未在本次实现中启用，但代码结构已预留）：
//   - 分支：可在 onSend 之后根据 info.match / 外部状态调用 reset() 或替换 step 列表；
//   - 条件步骤：可增加 expect 为函数 (buffer, ctx) => match 的匹配器类型；
//   - 步骤级钩子：可在 _completeStepIteration / _run 中插入 onStep 回调；
//   - 终端仿真：需要时在 ANSI 剥离之后接入 screen 模型（当前刻意不做，避免引入状态复杂度）。

import { Buffer } from 'node:buffer';
import { StringDecoder } from 'node:string_decoder';

// ============================================================================
// 常量与默认值
// ============================================================================

export const DEFAULT_STEP_TIMEOUT_MS = 30000;
export const DEFAULT_MAX_BUFFER_BYTES = 64 * 1024;
export const DEFAULT_MAX_BUFFER_CHARS = 64 * 1024;
export const ANSI_MAX_ESCAPE_LENGTH = 4096;

export const EXPECT_ENGINE_DEFAULTS = Object.freeze({
    timeoutMs: DEFAULT_STEP_TIMEOUT_MS,
    overallTimeoutMs: 0,
    maxBufferBytes: DEFAULT_MAX_BUFFER_BYTES,
    maxBufferChars: DEFAULT_MAX_BUFFER_CHARS,
    stripAnsi: true,
    overflowPolicy: 'truncate',
    autoStart: true,
});

// Node 的 setTimeout 超过 2^31-1 会溢出成 1ms，这里统一钳制。
const MAX_TIMER_MS = 2147483647;

// ============================================================================
// 最小 ANSI 流式剥离器
// ============================================================================
//
// 只删除转义序列，不删除普通控制字符；用状态机处理，因此序列被 chunk 切开也不会漏删。
// 覆盖：
//   - CSI：ESC [ 或 C1 0x9B，参数 0x30-0x3F、中间字节 0x20-0x2F、终止字节 0x40-0x7E
//   - OSC：ESC ] 或 C1 0x9D，以 BEL、ESC \ 或 C1 ST(0x9C) 结束
//   - DCS / SOS / PM / APC：ESC P/X/^/_ 或对应 C1，以 ST 结束
//   - 其他 ESC 序列：ESC + 中间字节(0x20-0x2F)* + 终止字节(0x30-0x7E)
//     （如 ESC ( B 字符集选择、ESC = / ESC > / ESC M 等）
// 超过 maxEscapeLength 的未终止序列会被放弃并回到普通文本状态，防止状态机卡死/内存增长。

const ST_NORMAL = 0;
const ST_ESC = 1;
const ST_ESC_INTERMEDIATE = 2;
const ST_CSI = 3;
const ST_OSC = 4;
const ST_OSC_ESC = 5;
const ST_STRING = 6;
const ST_STRING_ESC = 7;

const CH_ESC = 0x1b;
const CH_BEL = 0x07;
const CH_ST_C1 = 0x9c;
const CH_CSI_C1 = 0x9b;
const CH_OSC_C1 = 0x9d;
const CH_DCS_C1 = 0x90;
const CH_SOS_C1 = 0x98;
const CH_PM_C1 = 0x9e;
const CH_APC_C1 = 0x9f;

function isEscapeStarter(code) {
    return (
        code === CH_ESC ||
        code === CH_CSI_C1 ||
        code === CH_OSC_C1 ||
        code === CH_DCS_C1 ||
        code === CH_SOS_C1 ||
        code === CH_PM_C1 ||
        code === CH_APC_C1
    );
}

/**
 * 创建一个有状态的 ANSI 转义序列剥离器。
 * 同一实例按顺序 write 多个 chunk；跨 chunk 的转义序列会被正确剥离。
 *
 * @param {{ maxEscapeLength?: number }} [options]
 * @returns {{ write(chunk: string): string, reset(): void }}
 */
export function createAnsiStripper(options = {}) {
    const maxEscapeLength =
        options && options.maxEscapeLength !== undefined
            ? options.maxEscapeLength
            : ANSI_MAX_ESCAPE_LENGTH;
    if (
        typeof maxEscapeLength !== 'number' ||
        !Number.isInteger(maxEscapeLength) ||
        maxEscapeLength < 1
    ) {
        throw new RangeError('[expectEngine] maxEscapeLength 必须是正整数');
    }

    let state = ST_NORMAL;
    let escLen = 0;

    function reset() {
        state = ST_NORMAL;
        escLen = 0;
    }

    // 处理转义序列内部的一个字符。
    // 返回 true 表示当前序列异常中止，且当前字符应按普通文本输出（state 已复位为 NORMAL）。
    function stepEscape(code) {
        switch (state) {
            case ST_ESC:
                if (code === CH_ESC) {
                    // ESC ESC：视为新的转义序列开头
                    state = ST_ESC;
                    escLen = 1;
                    return false;
                }
                if (code === 0x5b /* [ */) {
                    state = ST_CSI;
                    return false;
                }
                if (code === 0x5d /* ] */) {
                    state = ST_OSC;
                    return false;
                }
                if (
                    code === 0x50 /* P */ ||
                    code === 0x58 /* X */ ||
                    code === 0x5e /* ^ */ ||
                    code === 0x5f /* _ */
                ) {
                    state = ST_STRING;
                    return false;
                }
                if (code >= 0x20 && code <= 0x2f) {
                    state = ST_ESC_INTERMEDIATE;
                    return false;
                }
                if (code >= 0x30 && code <= 0x7e) {
                    state = ST_NORMAL;
                    return false;
                }
                state = ST_NORMAL;
                return true;

            case ST_ESC_INTERMEDIATE:
                if (code === CH_ESC) {
                    state = ST_ESC;
                    escLen = 1;
                    return false;
                }
                if (code >= 0x20 && code <= 0x2f) {
                    return false;
                }
                if (code >= 0x30 && code <= 0x7e) {
                    state = ST_NORMAL;
                    return false;
                }
                state = ST_NORMAL;
                return true;

            case ST_CSI:
                if (code === CH_ESC) {
                    state = ST_ESC;
                    escLen = 1;
                    return false;
                }
                if (code >= 0x40 && code <= 0x7e) {
                    state = ST_NORMAL;
                    return false;
                }
                if (code >= 0x20 && code <= 0x3f) {
                    // 参数字节 0x30-0x3F 或中间字节 0x20-0x2F
                    return false;
                }
                state = ST_NORMAL;
                return true;

            case ST_OSC:
                if (code === CH_BEL || code === CH_ST_C1) {
                    state = ST_NORMAL;
                    return false;
                }
                if (code === CH_ESC) {
                    state = ST_OSC_ESC;
                    return false;
                }
                return false;

            case ST_OSC_ESC:
                if (code === 0x5c /* \ */) {
                    state = ST_NORMAL;
                    return false;
                }
                if (code === CH_ESC) {
                    state = ST_OSC_ESC;
                    return false;
                }
                state = ST_OSC;
                return false;

            case ST_STRING:
                if (code === CH_ST_C1) {
                    state = ST_NORMAL;
                    return false;
                }
                if (code === CH_ESC) {
                    state = ST_STRING_ESC;
                    return false;
                }
                return false;

            case ST_STRING_ESC:
                if (code === 0x5c /* \ */) {
                    state = ST_NORMAL;
                    return false;
                }
                if (code === CH_ESC) {
                    state = ST_STRING_ESC;
                    return false;
                }
                state = ST_STRING;
                return false;

            default:
                state = ST_NORMAL;
                return true;
        }
    }

    function write(chunk) {
        if (typeof chunk !== 'string') {
            throw new TypeError('[expectEngine] ansiStripper.write(chunk) 需要字符串');
        }
        if (chunk.length === 0) return '';

        let out = '';
        let i = 0;
        const n = chunk.length;

        while (i < n) {
            if (state === ST_NORMAL) {
                // 快速跳过普通文本，直到下一个转义序列起始字符
                let j = i;
                while (j < n && !isEscapeStarter(chunk.charCodeAt(j))) j++;
                if (j > i) {
                    out += chunk.slice(i, j);
                    i = j;
                    if (i >= n) break;
                }
                const starter = chunk.charCodeAt(i);
                escLen = 1;
                if (starter === CH_ESC) state = ST_ESC;
                else if (starter === CH_CSI_C1) state = ST_CSI;
                else if (starter === CH_OSC_C1) state = ST_OSC;
                else state = ST_STRING; // DCS / SOS / PM / APC
                i++;
                continue;
            }

            // 转义序列内部
            const code = chunk.charCodeAt(i);
            escLen += 1;
            if (escLen > maxEscapeLength) {
                // 过长的未终止序列：放弃该序列，把当前字符按普通文本重新处理
                state = ST_NORMAL;
                escLen = 0;
                continue;
            }
            i++;
            if (stepEscape(code)) {
                // 异常中止：该字符不吞掉，按普通文本输出
                out += chunk[i - 1];
            }
        }

        if (state === ST_NORMAL) escLen = 0;
        return out;
    }

    return { write, reset };
}

/**
 * 一次性剥离完整字符串中的 ANSI 转义序列（不保留尾部不完整序列）。
 * 需要流式处理 chunk 时请使用 createAnsiStripper() 或引擎的 stripAnsi 模式。
 *
 * @param {string} text
 * @returns {string}
 */
export function stripAnsi(text) {
    if (typeof text !== 'string') {
        throw new TypeError('[expectEngine] stripAnsi(text) 需要字符串');
    }
    if (text.length === 0) return '';
    return createAnsiStripper().write(text);
}

// ============================================================================
// 通用工具
// ============================================================================

function isRegExpObject(value) {
    return value instanceof RegExp || Object.prototype.toString.call(value) === '[object RegExp]';
}

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseTimeoutValue(value, fallback, label) {
    if (value === undefined || value === null) return fallback;
    if (value === Infinity || value === 0) return 0;
    if (typeof value !== 'number' || Number.isNaN(value)) {
        throw new Error(`${label} 必须是数字（毫秒）；0 或 Infinity 表示禁用`);
    }
    if (value < 0) {
        throw new Error(`${label} 不能为负数`);
    }
    return Math.min(value, MAX_TIMER_MS);
}

function parseLimitValue(value, fallback, label) {
    if (value === undefined || value === null) return fallback;
    if (value === Infinity || value === 0) return 0;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        throw new Error(`${label} 必须是非负整数；0 或 Infinity 表示不限制`);
    }
    return value;
}

function parseDelayValue(value) {
    if (value === undefined || value === null) return 0;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new Error('delayMs 必须是 ≥0 的有限数字');
    }
    return Math.min(value, MAX_TIMER_MS);
}

/**
 * 计算 UTF-8 字节数（按 Unicode 码点计数，避免把代理对拆开）。
 * 与 Buffer.byteLength(text, 'utf8') 的结果一致。
 */
function utf8BytesOfCodePoint(codePoint) {
    if (codePoint <= 0x7f) return 1;
    if (codePoint <= 0x7ff) return 2;
    if (codePoint <= 0xffff) return 3;
    return 4;
}

/**
 * 从字符串尾部保留尽可能多内容，同时满足字节数与 UTF-16 长度上限。
 * 返回的 text 不会以孤立的低代理项开头。
 *
 * @param {string} text
 * @param {number} maxBytes 0 表示不限制
 * @param {number} maxChars 0 表示不限制
 * @param {number} totalBytes text 的 UTF-8 字节数
 */
function truncateTail(text, maxBytes, maxChars, totalBytes) {
    let i = text.length;
    let keptBytes = 0;
    while (i > 0) {
        let unit = 1;
        const code = text.charCodeAt(i - 1);
        if (code >= 0xdc00 && code <= 0xdfff && i >= 2) {
            const high = text.charCodeAt(i - 2);
            if (high >= 0xd800 && high <= 0xdbff) unit = 2;
        }
        // 纳入这个码点后，剩余字符串的 UTF-16 长度
        if (maxChars > 0 && text.length - (i - unit) > maxChars) break;
        const codePoint = unit === 2 ? text.codePointAt(i - 2) : code;
        const bytes = utf8BytesOfCodePoint(codePoint);
        if (maxBytes > 0 && keptBytes + bytes > maxBytes) break;
        keptBytes += bytes;
        i -= unit;
    }
    const keptChars = text.length - i;
    return {
        text: i === 0 ? text : text.slice(i),
        chars: keptChars,
        bytes: keptBytes,
        droppedChars: i,
        droppedBytes: totalBytes - keptBytes,
    };
}

// ============================================================================
// ExpectEngine
// ============================================================================

class ExpectEngine {
    /**
     * 请通过 createExpectEngine() 创建实例。
     * @param {object} config 已校验/归一化的配置
     */
    constructor(config) {
        this._rawSteps = config.steps.slice();
        this._onSend = config.onSend || null;
        this._onDone = config.onDone || null;
        this._onTimeout = config.onTimeout || null;
        this._onError = config.onError || null;
        this._onOverflow = config.onOverflow || null;

        this._defaultStepTimeoutMs = config.timeoutMs;
        this._overallTimeoutMs = config.overallTimeoutMs;
        this._maxBufferBytes = config.maxBufferBytes;
        this._maxBufferChars = config.maxBufferChars;
        this._stripAnsi = config.stripAnsi;
        this._overflowPolicy = config.overflowPolicy;

        this._state = 'idle';
        this._steps = [];
        this._currentIndex = 0;
        this._executions = 0;
        this._sendCount = 0;

        this._buffer = '';
        this._bufferBytes = 0;
        this._decoder = new StringDecoder('utf8');
        this._ansiStripper = createAnsiStripper();

        this._runId = 0;
        this._processing = false;
        this._pendingStart = false;
        this._stepTimer = null;
        this._delayTimer = null;
        this._overallTimer = null;
        this._pendingSend = null;
        this._pendingSendReady = false;
        this._waitStartedAt = 0;
        this._startedAt = 0;
        this._lastError = null;

        if (config.autoStart) {
            this.start();
        }
    }

    // ------------------------------------------------------------------
    // 只读状态
    // ------------------------------------------------------------------

    get state() {
        return this._state;
    }

    get currentStepIndex() {
        return this._currentIndex;
    }

    get lastError() {
        return this._lastError;
    }

    /**
     * 返回当前状态快照（不包含终端内容，可安全用于诊断/日志）。
     */
    getState() {
        const step = this._steps[this._currentIndex] || null;
        return {
            state: this._state,
            stepIndex: this._currentIndex,
            stepName: step ? step.name : null,
            executions: this._executions,
            sends: this._sendCount,
            bufferChars: this._buffer.length,
            bufferBytes: this._bufferBytes,
            pendingDelay: Boolean(this._pendingSend),
            pendingStart: this._pendingStart,
        };
    }

    /**
     * 返回当前待匹配缓冲区（可见输出）。属于敏感数据，请勿写入日志。
     * 终态（done/timed_out/error/disposed）下缓冲区已释放，返回 ''。
     */
    getBuffer() {
        return this._buffer;
    }

    // ------------------------------------------------------------------
    // 生命周期
    // ------------------------------------------------------------------

    /**
     * 启动脚本（仅 idle 状态有效）。可在回调内调用，此时会延迟到当前回调栈退出后启动。
     * @returns {boolean} true 表示已开始/已排队启动；false 表示无法启动（已在运行、终态、配置错误等）
     */
    start() {
        if (this._state === 'disposed' || this._state !== 'idle') return false;
        if (this._processing) {
            this._pendingStart = true;
            return true;
        }

        // 若本次 start 是被 _flushPendingStart() 延后触发的（例如在 onSend/onDone 回调里
        // reset({ autoStart: true }) 之后又 feed 了新数据），则保留 reset 之后已缓冲的输入，
        // 不能在这里把 buffer/解码器/ANSI 状态清掉，否则会丢掉回调期间喂入的数据。
        const preserveInput = this._pendingStart;
        this._pendingStart = false;
        this._runId += 1;
        const runId = this._runId;
        this._clearTimers();
        this._cancelPendingSend();
        this._steps = [];
        this._currentIndex = 0;
        this._executions = 0;
        this._sendCount = 0;
        this._waitStartedAt = 0;
        this._startedAt = 0;
        this._lastError = null;
        if (!preserveInput) {
            this._buffer = '';
            this._bufferBytes = 0;
            this._decoder = new StringDecoder('utf8');
            this._ansiStripper = createAnsiStripper();
        }

        const prepared = this._prepareSteps();
        if (!prepared.ok) {
            this._state = 'error';
            this._lastError = prepared.error;
            this._emitError(prepared.error);
            if (this._state === 'error' && this._runId === runId) {
                this._buffer = '';
                this._bufferBytes = 0;
            }
            return false;
        }

        this._steps = prepared.steps;
        this._state = 'running';
        this._startedAt = Date.now();

        if (this._overallTimeoutMs > 0) {
            this._armOverallTimer();
        }

        this._run();
        return this._state !== 'error';
    }

    /**
     * 喂入终端输出。引擎 idle 时会先自动 start()。
     * @param {string | Buffer | Uint8Array} data
     * @returns {boolean} 该 chunk 是否被接受处理
     */
    feed(data) {
        if (this._state === 'disposed') return false;
        if (data === undefined || data === null) {
            throw new TypeError('[expectEngine] feed(data) 需要 string、Buffer 或 Uint8Array');
        }
        const binary = Buffer.isBuffer(data) || data instanceof Uint8Array;
        if (typeof data !== 'string' && !binary) {
            throw new TypeError('[expectEngine] feed(data) 需要 string、Buffer 或 Uint8Array');
        }

        if (this._state === 'idle') {
            if (this._processing) {
                this._pendingStart = true;
            } else {
                this.start();
                if (this._state === 'idle' && !this._pendingStart) {
                    return false;
                }
            }
        }

        const accepting =
            this._state === 'running' || (this._state === 'idle' && this._pendingStart);
        if (!accepting) return false;

        const runId = this._runId;
        const visible = this._ingest(data);
        if (visible.length > 0) {
            const ok = this._appendVisible(visible);
            if (!ok) return false;
        }

        if (this._state === 'running' && this._runId === runId) {
            this._run();
        } else if (this._state === 'idle' && this._pendingStart && !this._processing) {
            this._flushPendingStart();
        }

        return this._state !== 'error' && this._state !== 'disposed';
    }

    /**
     * 清理并回到 idle，可重新 start()/feed()。dispose 之后无效。
     * @param {{ autoStart?: boolean }} [options]
     * @returns {ExpectEngine}
     */
    reset(options = {}) {
        if (this._state === 'disposed') return this;
        let autoStart = false;
        if (options !== undefined && options !== null) {
            if (typeof options !== 'object' || Array.isArray(options)) {
                throw new TypeError('[expectEngine] reset(options) 的 options 必须是对象');
            }
            if (options.autoStart !== undefined && typeof options.autoStart !== 'boolean') {
                throw new TypeError('[expectEngine] reset({ autoStart }) 必须是布尔值');
            }
            autoStart = options.autoStart === true;
        }

        this._clearTimers();
        this._cancelPendingSend();
        this._runId += 1;
        this._state = 'idle';
        this._steps = [];
        this._currentIndex = 0;
        this._executions = 0;
        this._sendCount = 0;
        this._buffer = '';
        this._bufferBytes = 0;
        this._waitStartedAt = 0;
        this._startedAt = 0;
        this._lastError = null;
        this._pendingStart = false;
        this._decoder = new StringDecoder('utf8');
        this._ansiStripper = createAnsiStripper();

        if (autoStart) {
            if (this._processing) {
                this._pendingStart = true;
            } else {
                this.start();
            }
        }
        return this;
    }

    /**
     * 终态清理（不可复用）。清理定时器、延迟发送、缓冲区、解码器状态和回调引用。
     */
    dispose() {
        if (this._state === 'disposed') return;
        this._clearTimers();
        this._cancelPendingSend();
        this._runId += 1;
        this._state = 'disposed';
        this._pendingStart = false;
        this._buffer = '';
        this._bufferBytes = 0;
        this._steps = [];
        this._rawSteps = [];
        this._waitStartedAt = 0;
        this._decoder = new StringDecoder('utf8');
        this._ansiStripper = createAnsiStripper();
        this._onSend = null;
        this._onDone = null;
        this._onTimeout = null;
        this._onError = null;
        this._onOverflow = null;
    }

    // ------------------------------------------------------------------
    // 内部：配置编译/校验
    // ------------------------------------------------------------------

    /**
     * 校验并编译所有步骤（在任何发送发生之前）。
     * @returns {{ ok: true, steps: object[] } | { ok: false, error: object }}
     */
    _prepareSteps() {
        const compiled = [];
        const hasOnSend = typeof this._onSend === 'function';

        for (let index = 0; index < this._rawSteps.length; index++) {
            const raw = this._rawSteps[index];
            let stepName = `step-${index}`;
            if (raw && typeof raw === 'object' && raw.name !== undefined && raw.name !== null) {
                try {
                    stepName = String(raw.name);
                } catch {
                    stepName = `step-${index}`;
                }
            }

            const fail = (code, message, extra = {}) => ({
                ok: false,
                error: {
                    code,
                    message: `步骤 ${index}（${stepName}）: ${message}`,
                    stepIndex: index,
                    step: raw === undefined ? null : raw,
                    stepName,
                    ...extra,
                },
            });

            if (
                raw === null ||
                typeof raw !== 'object' ||
                Array.isArray(raw) ||
                Object.prototype.toString.call(raw) !== '[object Object]'
            ) {
                return fail('INVALID_STEP', '步骤必须是普通对象');
            }

            if (raw.isRegex !== undefined && raw.isRegex !== null && typeof raw.isRegex !== 'boolean') {
                return fail('INVALID_STEP', 'isRegex 必须是布尔值');
            }
            if (
                raw.caseSensitive !== undefined &&
                raw.caseSensitive !== null &&
                typeof raw.caseSensitive !== 'boolean'
            ) {
                return fail('INVALID_STEP', 'caseSensitive 必须是布尔值');
            }
            if (raw.once !== undefined && raw.once !== null && typeof raw.once !== 'boolean') {
                return fail('INVALID_REPEAT', 'once 必须是布尔值');
            }

            // ---- expect / pattern ----
            const expect = raw.expect;
            const isImmediate = expect === undefined || expect === null || expect === '';
            let pattern = null;
            let regexBased = false;

            if (!isImmediate) {
                if (typeof expect === 'string') {
                    regexBased = raw.isRegex === true;
                    const source = regexBased ? expect : escapeRegExp(expect);
                    const flags = raw.caseSensitive === true ? '' : 'i';
                    try {
                        pattern = new RegExp(source, flags);
                    } catch (error) {
                        return fail('INVALID_PATTERN', `无法编译正则: ${error.message}`, {
                            error,
                            patternSource: source,
                        });
                    }
                } else if (isRegExpObject(expect)) {
                    regexBased = true;
                    let flags = expect.flags;
                    if (raw.caseSensitive === true) {
                        flags = flags.replace(/i/g, '');
                    } else if (raw.caseSensitive === false && !flags.includes('i')) {
                        flags = `${flags}i`;
                    }
                    try {
                        // 克隆，绝不修改调用方传入的 RegExp（lastIndex 仍归调用方所有）
                        pattern = new RegExp(expect.source, flags);
                    } catch (error) {
                        return fail('INVALID_PATTERN', `无法克隆正则: ${error.message}`, {
                            error,
                            patternSource: expect.source,
                        });
                    }
                } else {
                    return fail(
                        'INVALID_EXPECT',
                        'expect 必须是字符串、RegExp、空字符串、null 或 undefined'
                    );
                }
            }

            // ---- send ----
            let send = null;
            if (raw.send !== undefined && raw.send !== null) {
                if (typeof raw.send !== 'string') {
                    return fail('INVALID_SEND', 'send 必须是字符串（或省略/null）');
                }
                if (raw.send.length > 0) {
                    send = raw.send;
                }
            }
            if (send !== null && !hasOnSend) {
                return fail('MISSING_ON_SEND', '步骤需要发送数据，但创建引擎时没有提供 onSend 函数');
            }

            // ---- repeat / once ----
            let repeat;
            if (raw.repeat === undefined || raw.repeat === null || raw.repeat === false) {
                repeat = 1;
            } else if (raw.repeat === true || raw.repeat === Infinity) {
                repeat = Infinity;
            } else if (
                typeof raw.repeat === 'number' &&
                Number.isInteger(raw.repeat) &&
                raw.repeat >= 1
            ) {
                repeat = raw.repeat;
            } else {
                return fail('INVALID_REPEAT', 'repeat 必须是 true、false、Infinity 或 ≥1 的整数');
            }
            if (raw.once === true) {
                if (repeat !== 1) {
                    return fail(
                        'INVALID_REPEAT',
                        'once: true 不能与 repeat > 1 或 repeat: true 同时使用'
                    );
                }
                repeat = 1;
            }
            if (isImmediate && repeat === Infinity) {
                return fail('INVALID_REPEAT', '立即步骤（expect 为空）不支持无限 repeat');
            }

            // ---- delayMs ----
            let delayMs;
            try {
                delayMs = parseDelayValue(raw.delayMs);
            } catch (error) {
                return fail('INVALID_DELAY', error.message);
            }

            // ---- timeoutMs ----
            let timeoutMs;
            if (raw.timeoutMs === undefined || raw.timeoutMs === null) {
                timeoutMs = this._defaultStepTimeoutMs;
            } else {
                try {
                    timeoutMs = parseTimeoutValue(raw.timeoutMs, this._defaultStepTimeoutMs, 'timeoutMs');
                } catch (error) {
                    return fail('INVALID_TIMEOUT', error.message);
                }
            }

            const effectiveCaseSensitive = pattern
                ? !pattern.flags.includes('i')
                : raw.caseSensitive === true;

            compiled.push({
                index,
                name: stepName,
                raw,
                expect,
                isImmediate,
                pattern,
                isRegex: regexBased,
                caseSensitive: effectiveCaseSensitive,
                send,
                delayMs,
                timeoutMs,
                repeat,
                once: raw.once === true,
            });
        }

        return { ok: true, steps: compiled };
    }

    // ------------------------------------------------------------------
    // 内部：主循环
    // ------------------------------------------------------------------

    _run() {
        if (this._processing) return;
        if (this._state !== 'running') {
            this._flushPendingStart();
            return;
        }

        this._processing = true;
        const runId = this._runId;

        try {
            // 延迟发送到期：完成上一轮匹配对应的发送/推进
            if (this._pendingSend && this._pendingSendReady) {
                const pending = this._pendingSend;
                this._pendingSend = null;
                this._pendingSendReady = false;
                if (
                    pending.runId === runId &&
                    this._steps[this._currentIndex] === pending.step &&
                    this._executions + 1 === pending.execution
                ) {
                    this._completeStepIteration(pending.step, pending.match);
                }
            }

            while (this._state === 'running' && this._runId === runId) {
                if (this._pendingSend) break; // 正在等待延迟发送

                const step = this._steps[this._currentIndex];
                if (!step) {
                    this._finish();
                    break;
                }

                if (step.isImmediate) {
                    if (this._executions >= step.repeat) {
                        // 防御性推进（正常流程不会走到）
                        this._currentIndex += 1;
                        this._executions = 0;
                        continue;
                    }
                    if (step.delayMs > 0) {
                        this._scheduleDelayedSend(step, null, runId);
                        break;
                    }
                    this._completeStepIteration(step, null);
                    continue;
                }

                const match = this._matchStep(step);
                if (this._state !== 'running' || this._runId !== runId) break;
                if (!match) {
                    this._ensureStepTimer(step);
                    break;
                }

                this._clearStepTimer();
                this._waitStartedAt = 0;

                // 零宽匹配 + 还需要继续重复 => 会无限循环，直接报错（不发送）
                if (
                    match.match.length === 0 &&
                    step.repeat > 1 &&
                    this._executions + 1 < step.repeat
                ) {
                    this._fail({
                        code: 'ZERO_LENGTH_REPEAT',
                        message: `步骤 ${step.index}（${step.name}）的正则产生了零宽匹配，但该步骤还需要继续重复；继续重复会无限循环`,
                        stepIndex: step.index,
                        step: step.raw,
                        stepName: step.name,
                        execution: this._executions + 1,
                        repeat: step.repeat,
                        matchIndex: match.matchIndex,
                    });
                    break;
                }

                // 先消费（从缓冲区开头到本次匹配末尾），再延迟/发送
                this._consume(match.matchIndex + match.match.length);

                if (step.delayMs > 0) {
                    this._scheduleDelayedSend(step, match, runId);
                    break;
                }

                this._completeStepIteration(step, match);
            }
        } finally {
            this._processing = false;
            this._flushPendingStart();
        }
    }

    _flushPendingStart() {
        if (this._pendingStart && this._state === 'idle' && !this._processing) {
            // 不清 _pendingStart：交给 start() 读取 preserveInput 并清除
            this.start();
        }
    }

    /**
     * 完成当前步骤的一轮：调用 onSend（如有）、计数、必要时推进步骤。
     * 调用前提：已清除步骤超时、已消费匹配（或为立即步骤）。
     */
    _completeStepIteration(step, match) {
        const runId = this._runId;
        const execution = this._executions + 1;

        this._clearStepTimer();
        this._waitStartedAt = 0;

        if (step.send !== null) {
            const onSend = this._onSend;
            if (typeof onSend !== 'function') {
                this._fail({
                    code: 'MISSING_ON_SEND',
                    message: `步骤 ${step.index}（${step.name}）需要发送数据，但没有 onSend 函数`,
                    stepIndex: step.index,
                    step: step.raw,
                    stepName: step.name,
                    execution,
                });
                return;
            }
            const info = {
                stepIndex: step.index,
                stepName: step.name,
                execution,
                match: match ? match.match : null,
                matchIndex: match ? match.matchIndex : -1,
                captures: match ? match.captures : null,
            };
            try {
                onSend(step.send, step.raw, info);
            } catch (error) {
                this._fail({
                    code: 'ON_SEND_ERROR',
                    message: `onSend 回调抛错（步骤 ${step.index}）`,
                    stepIndex: step.index,
                    step: step.raw,
                    stepName: step.name,
                    execution,
                    error,
                });
                return;
            }
            if (this._state !== 'running' || this._runId !== runId) return;
            this._sendCount += 1;
        }

        if (this._state !== 'running' || this._runId !== runId) return;

        this._executions += 1;

        if (this._executions >= step.repeat) {
            this._currentIndex += 1;
            this._executions = 0;
        }
    }

    _finish() {
        if (this._state !== 'running') return;
        const runId = this._runId;
        const stepCount = this._steps.length;
        const sends = this._sendCount;
        const elapsedMs = Math.max(0, Math.round(Date.now() - this._startedAt));

        this._clearTimers();
        this._cancelPendingSend();
        this._waitStartedAt = 0;
        this._state = 'done';

        const onDone = this._onDone;
        if (typeof onDone === 'function') {
            try {
                onDone({ steps: stepCount, sends, elapsedMs });
            } catch (error) {
                this._emitError({
                    code: 'ON_DONE_ERROR',
                    message: 'onDone 回调抛错',
                    stepIndex: stepCount,
                    step: null,
                    stepName: null,
                    steps: stepCount,
                    sends,
                    error,
                });
            }
        }

        if (this._state === 'done' && this._runId === runId) {
            this._buffer = '';
            this._bufferBytes = 0;
        }
    }

    _timeout(kind, timeoutMs, elapsedMs) {
        if (this._state !== 'running') return;
        const runId = this._runId;
        const step = this._steps[this._currentIndex] || null;

        this._clearTimers();
        this._cancelPendingSend();
        this._waitStartedAt = 0;
        this._state = 'timed_out';
        this._runId += 1; // 使任何已排队但未清除的回调失效

        const info = {
            stepIndex: step ? step.index : this._currentIndex,
            step: step ? step.raw : null,
            stepName: step ? step.name : null,
            buffer: this._buffer,
            kind,
            timeoutMs,
            elapsedMs: Math.max(0, Math.round(elapsedMs)),
        };

        const onTimeout = this._onTimeout;
        if (typeof onTimeout === 'function') {
            try {
                onTimeout(info);
            } catch (error) {
                this._emitError({
                    code: 'ON_TIMEOUT_ERROR',
                    message: 'onTimeout 回调抛错',
                    stepIndex: info.stepIndex,
                    step: info.step,
                    stepName: info.stepName,
                    kind,
                    error,
                });
            }
        }

        // 若回调里没有 reset/重新 start，则释放缓冲区
        if (this._state === 'timed_out' && this._runId === runId + 1) {
            this._buffer = '';
            this._bufferBytes = 0;
        }
    }

    _fail(info) {
        // running 下的匹配/发送/溢出错误；或延迟启动（回调内 reset 后尚未真正 start）
        // 期间发生的缓冲区溢出等错误。
        const isRunning = this._state === 'running';
        const isPendingStart = this._state === 'idle' && this._pendingStart;
        if (!isRunning && !isPendingStart) return;
        const runId = this._runId;

        this._clearTimers();
        this._cancelPendingSend();
        this._waitStartedAt = 0;
        this._pendingStart = false;
        this._state = 'error';
        this._lastError = info;
        this._emitError(info);

        if (this._state === 'error' && this._runId === runId) {
            this._buffer = '';
            this._bufferBytes = 0;
        }
    }

    _emitError(info) {
        this._lastError = info;
        const onError = this._onError;
        if (typeof onError !== 'function') return;
        try {
            onError(info);
        } catch (handlerError) {
            // onError 自身抛错也不能让定时器/事件回调崩溃
            this._lastError = { ...info, handlerError };
        }
    }

    // ------------------------------------------------------------------
    // 内部：匹配/缓冲区
    // ------------------------------------------------------------------

    _matchStep(step) {
        const pattern = step.pattern;
        const buffer = this._buffer;
        pattern.lastIndex = 0;
        let result;
        try {
            result = pattern.exec(buffer);
        } catch (error) {
            this._fail({
                code: 'PATTERN_ERROR',
                message: `步骤 ${step.index}（${step.name}）的正则匹配执行失败: ${error.message}`,
                stepIndex: step.index,
                step: step.raw,
                stepName: step.name,
                error,
            });
            return null;
        } finally {
            pattern.lastIndex = 0;
        }
        if (!result) return null;
        return {
            match: result[0],
            matchIndex: result.index,
            captures: result.slice(1),
        };
    }

    _consume(count) {
        if (!(count > 0)) return;
        const cut = Math.min(count, this._buffer.length);
        this._buffer = this._buffer.slice(cut);
        // 重新计算字节数，避免代理对边界导致的长短不一致
        this._bufferBytes = this._buffer.length > 0 ? Buffer.byteLength(this._buffer, 'utf8') : 0;
    }

    /**
     * 解码一个输入 chunk：Buffer 走流式 UTF-8 解码，字符串直接使用；随后按需剥离 ANSI。
     * @returns {string} 可见文本
     */
    _ingest(data) {
        let decoded;
        if (typeof data === 'string') {
            // 字符串与 Buffer 混用时，先把解码器里残留的不完整字节吐出并重置
            let pending = '';
            try {
                pending = this._decoder.end();
            } catch {
                // 忽略 flush 异常，按空串处理
            }
            this._decoder = new StringDecoder('utf8');
            decoded = pending + data;
        } else {
            const buf = Buffer.isBuffer(data)
                ? data
                : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
            decoded = this._decoder.write(buf);
        }
        if (decoded.length === 0) return '';
        return this._stripAnsi ? this._ansiStripper.write(decoded) : decoded;
    }

    /**
     * 把可见文本追加到待匹配缓冲区，并按配置处理溢出。
     * @returns {boolean} false 表示触发 BUFFER_OVERFLOW 错误（已终止）
     */
    _appendVisible(text) {
        const textChars = text.length;
        const textBytes = Buffer.byteLength(text, 'utf8');
        const totalChars = this._buffer.length + textChars;
        const totalBytes = this._bufferBytes + textBytes;
        const overChars = this._maxBufferChars > 0 && totalChars > this._maxBufferChars;
        const overBytes = this._maxBufferBytes > 0 && totalBytes > this._maxBufferBytes;

        if (!overChars && !overBytes) {
            this._buffer = this._buffer + text;
            this._bufferBytes = totalBytes;
            return true;
        }

        const currentStep = this._steps[this._currentIndex] || null;

        if (this._overflowPolicy === 'error') {
            this._fail({
                code: 'BUFFER_OVERFLOW',
                message:
                    `终端输出缓冲区超过限制（当前 ${totalChars} 字符 / ${totalBytes} 字节；` +
                    `上限 ${this._maxBufferChars > 0 ? this._maxBufferChars : '∞'} 字符 / ` +
                    `${this._maxBufferBytes > 0 ? this._maxBufferBytes : '∞'} 字节）`,
                stepIndex: currentStep ? currentStep.index : this._currentIndex,
                step: currentStep ? currentStep.raw : null,
                stepName: currentStep ? currentStep.name : null,
                maxBufferChars: this._maxBufferChars,
                maxBufferBytes: this._maxBufferBytes,
                bufferedChars: this._buffer.length,
                bufferedBytes: this._bufferBytes,
                incomingChars: textChars,
                incomingBytes: textBytes,
                resultingChars: totalChars,
                resultingBytes: totalBytes,
                overflowPolicy: 'error',
            });
            return false;
        }

        // 默认策略：从头部丢弃最旧内容，保留最新尾部
        const combined = this._buffer + text;
        const truncated = truncateTail(
            combined,
            this._maxBufferBytes,
            this._maxBufferChars,
            totalBytes
        );
        this._buffer = truncated.text;
        this._bufferBytes = truncated.bytes;

        const onOverflow = this._onOverflow;
        if (typeof onOverflow === 'function') {
            const info = {
                droppedChars: truncated.droppedChars,
                droppedBytes: truncated.droppedBytes,
                bufferChars: truncated.chars,
                bufferBytes: truncated.bytes,
                maxBufferChars: this._maxBufferChars,
                maxBufferBytes: this._maxBufferBytes,
                stepIndex: currentStep ? currentStep.index : this._currentIndex,
                stepName: currentStep ? currentStep.name : null,
            };
            try {
                onOverflow(info);
            } catch (error) {
                this._emitError({
                    code: 'ON_OVERFLOW_ERROR',
                    message: 'onOverflow 回调抛错',
                    stepIndex: info.stepIndex,
                    step: currentStep ? currentStep.raw : null,
                    stepName: info.stepName,
                    error,
                });
            }
        }
        return true;
    }

    // ------------------------------------------------------------------
    // 内部：定时器
    // ------------------------------------------------------------------

    _ensureStepTimer(step) {
        if (this._state !== 'running' || this._stepTimer || this._pendingSend) return;
        if (step.isImmediate || !(step.timeoutMs > 0)) return;

        const runId = this._runId;
        const index = step.index;
        const execution = this._executions;
        const timeoutMs = step.timeoutMs;
        this._waitStartedAt = Date.now();

        this._stepTimer = setTimeout(() => {
            this._stepTimer = null;
            if (
                this._state !== 'running' ||
                this._runId !== runId ||
                this._currentIndex !== index ||
                this._executions !== execution ||
                this._pendingSend
            ) {
                return;
            }
            const elapsed = this._waitStartedAt
                ? Date.now() - this._waitStartedAt
                : timeoutMs;
            this._waitStartedAt = 0;
            this._timeout('step', timeoutMs, elapsed);
        }, timeoutMs);
    }

    _armOverallTimer() {
        if (!(this._overallTimeoutMs > 0)) return;
        const runId = this._runId;
        const timeoutMs = this._overallTimeoutMs;
        this._overallTimer = setTimeout(() => {
            this._overallTimer = null;
            if (this._state !== 'running' || this._runId !== runId) return;
            const elapsed = this._startedAt ? Date.now() - this._startedAt : timeoutMs;
            this._timeout('overall', timeoutMs, elapsed);
        }, timeoutMs);
    }

    _scheduleDelayedSend(step, match, runId) {
        const execution = this._executions + 1;
        const pending = { runId, step, match, execution };
        this._pendingSend = pending;
        this._pendingSendReady = false;
        this._delayTimer = setTimeout(() => {
            this._delayTimer = null;
            if (
                this._state !== 'running' ||
                this._runId !== runId ||
                this._pendingSend !== pending
            ) {
                return;
            }
            this._pendingSendReady = true;
            this._run();
        }, step.delayMs);
    }

    _clearStepTimer() {
        if (this._stepTimer) {
            clearTimeout(this._stepTimer);
            this._stepTimer = null;
        }
    }

    _clearTimers() {
        this._clearStepTimer();
        if (this._delayTimer) {
            clearTimeout(this._delayTimer);
            this._delayTimer = null;
        }
        if (this._overallTimer) {
            clearTimeout(this._overallTimer);
            this._overallTimer = null;
        }
    }

    _cancelPendingSend() {
        this._pendingSend = null;
        this._pendingSendReady = false;
        if (this._delayTimer) {
            clearTimeout(this._delayTimer);
            this._delayTimer = null;
        }
    }
}

// ============================================================================
// 工厂
// ============================================================================

/**
 * 创建一个终端登录脚本 / Expect 引擎。
 *
 * @param {object} options
 * @param {Array<object>} options.steps 步骤列表（详见文件头注释）
 * @param {(sendString: string, step: object, info: object) => void} [options.onSend]
 *        发送回调；只要存在带 send 的步骤就必须提供。
 * @param {(info: { steps: number, sends: number, elapsedMs: number }) => void} [options.onDone]
 * @param {(info: object) => void} [options.onTimeout]
 * @param {(info: object) => void} [options.onError]
 * @param {(info: object) => void} [options.onOverflow]
 * @param {number} [options.timeoutMs=30000] 每个等待步骤的默认超时；0/Infinity 禁用
 * @param {number} [options.overallTimeoutMs=0] 整体超时；0/Infinity 禁用
 * @param {number} [options.maxBufferBytes=65536] 缓冲区 UTF-8 字节上限；0/Infinity 不限制
 * @param {number} [options.maxBufferChars=65536] 缓冲区 UTF-16 长度上限；0/Infinity 不限制
 * @param {boolean} [options.stripAnsi=true] 是否先剥离 ANSI 转义序列
 * @param {'truncate' | 'error'} [options.overflowPolicy='truncate'] 缓冲区溢出策略
 * @param {boolean} [options.autoStart=true] 创建后是否立即 start()
 * @returns {ExpectEngine}
 */
export function createExpectEngine(options) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
        throw new TypeError('[expectEngine] createExpectEngine(options) 需要选项对象');
    }

    const { steps } = options;
    if (!Array.isArray(steps)) {
        throw new TypeError('[expectEngine] steps 必须是数组');
    }

    const callbacks = [
        ['onSend', options.onSend],
        ['onDone', options.onDone],
        ['onTimeout', options.onTimeout],
        ['onError', options.onError],
        ['onOverflow', options.onOverflow],
    ];
    for (const [name, fn] of callbacks) {
        if (fn !== undefined && fn !== null && typeof fn !== 'function') {
            throw new TypeError(`[expectEngine] ${name} 必须是函数`);
        }
    }

    const stripAnsiOption = options.stripAnsi === undefined ? true : options.stripAnsi;
    if (typeof stripAnsiOption !== 'boolean') {
        throw new TypeError('[expectEngine] stripAnsi 必须是布尔值');
    }
    const autoStart = options.autoStart === undefined ? true : options.autoStart;
    if (typeof autoStart !== 'boolean') {
        throw new TypeError('[expectEngine] autoStart 必须是布尔值');
    }
    const overflowPolicy = options.overflowPolicy === undefined ? 'truncate' : options.overflowPolicy;
    if (overflowPolicy !== 'truncate' && overflowPolicy !== 'error') {
        throw new TypeError("[expectEngine] overflowPolicy 只能是 'truncate' 或 'error'");
    }

    let timeoutMs;
    let overallTimeoutMs;
    let maxBufferBytes;
    let maxBufferChars;
    try {
        timeoutMs = parseTimeoutValue(options.timeoutMs, DEFAULT_STEP_TIMEOUT_MS, 'timeoutMs');
        overallTimeoutMs = parseTimeoutValue(options.overallTimeoutMs, 0, 'overallTimeoutMs');
        maxBufferBytes = parseLimitValue(
            options.maxBufferBytes,
            DEFAULT_MAX_BUFFER_BYTES,
            'maxBufferBytes'
        );
        maxBufferChars = parseLimitValue(
            options.maxBufferChars,
            DEFAULT_MAX_BUFFER_CHARS,
            'maxBufferChars'
        );
    } catch (error) {
        throw new RangeError(`[expectEngine] ${error.message}`, { cause: error });
    }

    return new ExpectEngine({
        steps,
        onSend: options.onSend || null,
        onDone: options.onDone || null,
        onTimeout: options.onTimeout || null,
        onError: options.onError || null,
        onOverflow: options.onOverflow || null,
        timeoutMs,
        overallTimeoutMs,
        maxBufferBytes,
        maxBufferChars,
        stripAnsi: stripAnsiOption,
        overflowPolicy,
        autoStart,
    });
}

export default createExpectEngine;
