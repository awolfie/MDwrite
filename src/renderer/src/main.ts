import 'katex/dist/katex.min.css'
import './styles/app.css'
import './styles/editor.css'
import { App } from './app'

const app = new App(document.getElementById('app')!)
void app.start()
