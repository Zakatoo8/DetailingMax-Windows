import { useEffect,useRef,useState,type FormEvent } from 'react'
import { Button,Field,Segmented,Toast,Toggle, type Tab } from '../../components/ui'
import { getSetting,setSetting } from '../../db/settings'
import { preferences } from '../../db/preferences'
import { cleanUserName } from '../../lib/user-name'
import { ServiceSettings } from '../inventory/Inventory'
import { ru } from '../../i18n/ru'
import { BackupSettings } from './BackupSettings'
import './settings.css'

export type ThemePreference='system'|'light'|'dark'
export type Section='appearance'|'services'|'backup'|'about'
export type SettingsProps={theme:ThemePreference;onTheme:(theme:ThemePreference)=>void;reduced:boolean;onReduced:(value:boolean)=>void}
const sections:Record<Section,string>={appearance:'Внешний вид',services:'Услуги и цены',backup:'Резервная копия',about:'О приложении'}
const themes=['Системная','Светлая','Тёмная'] as const
const themeValues:ThemePreference[]=['system','light','dark']
const tabs:Record<Tab,string>={cars:'Автомобили',calendar:'Календарь',goods:'Товары',clients:'Клиенты',settings:'Настройки'}

export function Settings({theme,onTheme,reduced,onReduced,target,onTargetHandled,onDiagnostics}:SettingsProps&{target?:Section;onTargetHandled:()=>void;onDiagnostics:()=>void}){
  const [section,setSection]=useState<Section>(target??'appearance')
  const versionClicks=useRef({count:0,last:0})
  function onVersionClick(){
    const now=performance.now()
    const count=now-versionClicks.current.last<650?versionClicks.current.count+1:1
    versionClicks.current={count:count===5?0:count,last:now}
    if(count===5)onDiagnostics()
  }
  const [name,setName]=useState('')
  const [threshold,setThreshold]=useState('2')
  const [startup,setStartup]=useState('cars')
  const [info,setInfo]=useState<{version:string;path:string}>()
  const [error,setError]=useState('')
  const [toast,setToast]=useState('')
  useEffect(()=>{
    let alive=true
    Promise.all([getSetting('user_name'),getSetting('stock_threshold'),getSetting('startup_tab'),preferences.info()])
      .then(([name,threshold,startup,info])=>{
        if(!alive)return
        setName(name??'');setThreshold(threshold??'2');setStartup(startup??'cars');setInfo(info)
      },()=>{if(alive)setError('Не удалось загрузить настройки.')})
    return()=>{alive=false}
  },[])
  useEffect(()=>{if(target){setSection(target);onTargetHandled()}},[target,onTargetHandled])
  useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(''),2400);return()=>clearTimeout(timer)},[toast])
  async function saveValue(key:string,value:string){await setSetting(key,value);setToast('Настройки сохранены')}
  function errorText(cause:unknown){setError(typeof cause==='string'?cause:'Не удалось выполнить действие.')}
  async function saveName(event:FormEvent){
    event.preventDefault();setError('')
    if(!/[А-Яа-яЁё]/.test(name)){setError('Введите имя кириллицей.');return}
    try{await saveValue('user_name',name.trim())}catch(e){errorText(e)}
  }
  return <div className="settings-page"><h1>Настройки</h1>
    <div className="settings-columns"><nav aria-label="Разделы настроек">{Object.entries(sections).map(([key,label])=>
      <button key={key} aria-current={section===key?'page':undefined} onClick={()=>{setSection(key as Section);setError('')}}>{label}</button>)}</nav>
      <div className="settings-body">
        {error&&<p role="alert" className="order-error">{error}</p>}
        {section==='appearance'&&<>
          <div className="settings-tile"><strong>Тема</strong><Segmented options={themes} value={themes[themeValues.indexOf(theme)]} label="Тема приложения"
            onChange={value=>onTheme(themeValues[themes.indexOf(value as typeof themes[number])])}/></div>
          <form className="settings-tile" onSubmit={saveName}><Field label="Как к вам обращаться?" autoComplete="off" maxLength={40}
            value={name} onChange={event=>setName(cleanUserName(event.target.value))}/><Button type="submit">Сохранить имя</Button></form>
          <div className="settings-tile"><div><strong>{ru.settingsCopy.reducedMotion}</strong><small>{ru.settingsCopy.reducedMotionDetail}</small></div>
            <Toggle label={ru.settingsCopy.reducedMotion} checked={reduced} onChange={onReduced} />
          </div>
          <label className="settings-tile"><strong>Экран при запуске</strong><select value={startup} onChange={e=>{setStartup(e.target.value);void saveValue('startup_tab',e.target.value).catch(errorText)}}>
            {Object.entries(tabs).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
          <form className="settings-tile" onSubmit={event=>{event.preventDefault();void saveValue('stock_threshold',threshold).catch(errorText)}}>
            <Field label="Стандартный порог «Мало»" min="0" step="1" required type="number" value={threshold} onChange={e=>setThreshold(e.target.value)}/>
            <Button ghost type="submit">Сохранить порог</Button></form>
        </>}
        {section==='services'&&<ServiceSettings/>}
        {section==='backup'&&<BackupSettings/>}
        {section==='about'&&<div className="settings-tile"><div><button type="button" onClick={onVersionClick}>{ru.diagnostics.versionTitle(info?.version??'')}</button><small>{info?.path}</small></div></div>}
      </div>
    </div>
    {toast&&<Toast>{toast}</Toast>}
  </div>
}
