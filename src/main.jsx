import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './i18n'
import App from './App.jsx'

//<StrictMode><App /></StrictMode>,被替换掉了，因为和Xterm冲突
createRoot(document.getElementById('root')).render(
    <App />
)
