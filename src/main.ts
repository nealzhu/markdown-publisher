import { mount } from 'svelte'
import 'lxgw-wenkai-webfont/lxgwwenkai-regular.css'
import './style.css'
import App from './App.svelte'

mount(App, { target: document.getElementById('app')! })
