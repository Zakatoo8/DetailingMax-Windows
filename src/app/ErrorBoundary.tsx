import { Component, type ErrorInfo, type ReactNode } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { Button } from '../components/ui'
import { ru } from '../i18n/ru'

export function logFailure(message:string) {
  console.error(message)
  if(isTauri()) void invoke('log_runtime_error',{message}).catch(console.error)
}
export function observeRuntimeFailures(){
  window.addEventListener('error',event=>logFailure(event.error instanceof Error?event.error.stack??event.error.message:event.message))
  window.addEventListener('unhandledrejection',event=>logFailure(event.reason instanceof Error?event.reason.stack??event.reason.message:String(event.reason)))
}

export class ErrorBoundary extends Component<{children:ReactNode},{failed:boolean;restartError:boolean}> {
  state={failed:false,restartError:false}
  static getDerivedStateFromError(){return {failed:true}}
  componentDidCatch(error:Error, info:ErrorInfo){
    logFailure((error.stack??error.message)+' '+(info.componentStack??''))
  }
  restart(){
    if(!isTauri()){location.reload();return}
    void invoke('restart_app').catch(()=>this.setState({restartError:true}))
  }
  render(){
    if(!this.state.failed)return this.props.children
    return <main className="runtime-error" role="alert">
      <div><h1>{ru.runtimeError.title}</h1><p>{ru.runtimeError.body}</p>
        <Button onClick={()=>this.restart()}>{ru.runtimeError.restart}</Button>
        {this.state.restartError&&<p>{ru.runtimeError.restartError}</p>}
      </div>
    </main>
  }
}
