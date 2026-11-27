import { useEffect,useState,type FormEvent } from 'react'
import { open,save } from '@tauri-apps/plugin-dialog'
import { Button,Field,Modal,Segmented,Toast, type Tab } from '../../components/ui'
import { getSetting,setSetting } from '../../db/settings'
import { preferences } from '../../db/preferences'
import { cleanUserName } from '../../lib/user-name'
import { ServiceSettings } from '../inventory/Inventory'
import { CatalogSettings } from './CatalogSettings'
import './settings.css'

export type ThemePreference='system'|'light'|'dark'
export type Section='appearance'|'services'|'catalog'|'backup'|'about'
export type SettingsProps={theme:ThemePreference;onTheme:(theme:ThemePreference)=>void;reduced:boolean;onReduced:(value:boolean)=>void}
const sections:Record<Section,string>={appearance:'Внешний вид',services:'Услуги и цены',catalog:'Справочник авто',backup:'Резервная копия',about:'О приложении'}
const themes=['Системная','Светлая','Тёмная'] as const
const themeValues:ThemePreference[]=['system','light','dark']
const filter=[{name:'База DetailingMax',extensions:['sqlite3','sqlite','db']}]
const tabs:Record<Tab,string>={cars:'Автомобили',calendar:'Календарь',goods:'Товары',clients:'Клиенты',settings:'Настройки'}

export function Settings({theme,onTheme,reduced,onReduced,target}:SettingsProps&{target?:Section}){
  const [section,setSection]=useState<Section>(target??'appearance')
  const [name,setName]=useState('')
  const [week,setWeek]=useState('1')
  const [threshold,setThreshold]=useState('2')
  const [startup,setStartup]=useState('cars')
  const [info,setInfo]=useState<{version:string;path:string}>()
  const [error,setError]=useState('')
  const [toast,setToast]=useState('')
  const [restore,setRestore]=useState<string>()
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    let alive=true
    Promise.all([getSetting('user_name'),getSetting('week_start'),getSetting('stock_threshold'),getSetting('startup_tab'),preferences.info()])
      .then(([name,week,threshold,startup,info])=>{
        if(!alive)return
        setName(name??'');setWeek(week??'1');setThreshold(threshold??'2');setStartup(startup??'cars');setInfo(info)
      },()=>{if(alive)setError('Не удалось загрузить настройки.')})
    return()=>{alive=false}
  },[])
  useEffect(()=>{if(target)setSection(target)},[target])
  useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(''),2400);return()=>clearTimeout(timer)},[toast])
  async function saveValue(key:string,value:string){await setSetting(key,value);setToast('Настройки сохранены')}
  function errorText(cause:unknown){setError(typeof cause==='string'?cause:'Не удалось выполнить действие.')}
  async function saveName(event:FormEvent){
    event.preventDefault();setError('')
    if(!/[А-Яа-яЁё]/.test(name)){setError('Введите имя кириллицей.');return}
    try{await saveValue('user_name',name.trim())}catch(e){errorText(e)}
  }
  async function backup(){
    if(busy)return;setError('');setBusy(true)
    try{const path=await save({defaultPath:'DetailingMax.sqlite3',filters:filter});if(path){await preferences.backup(path);setToast('Резервная копия сохранена')}}
    catch(e){errorText(e)}finally{setBusy(false)}
  }
  async function selectRestore(){
    if(busy)return;setError('');setBusy(true)
    try{const path=await open({multiple:false,filters:filter});if(typeof path==='string'){await preferences.checkBackup(path);setRestore(path)}}
    catch(e){errorText(e)}finally{setBusy(false)}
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
          <label className="settings-tile"><strong>Уменьшенная анимация</strong><input type="checkbox" checked={reduced}
            onChange={e=>onReduced(e.target.checked)}/></label>
          <label className="settings-tile"><strong>Начало недели</strong><select value={week} onChange={e=>{setWeek(e.target.value);void saveValue('week_start',e.target.value).catch(errorText)}}>
            <option value="1">Понедельник</option><option value="0">Воскресенье</option></select></label>
          <label className="settings-tile"><strong>Экран при запуске</strong><select value={startup} onChange={e=>{setStartup(e.target.value);void saveValue('startup_tab',e.target.value).catch(errorText)}}>
            {Object.entries(tabs).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
          <form className="settings-tile" onSubmit={event=>{event.preventDefault();void saveValue('stock_threshold',threshold).catch(errorText)}}>
            <Field label="Стандартный порог «Мало»" min="0" step="1" required type="number" value={threshold} onChange={e=>setThreshold(e.target.value)}/>
            <Button ghost type="submit">Сохранить порог</Button></form>
        </>}
        {section==='services'&&<ServiceSettings/>}
        {section==='catalog'&&<CatalogSettings/>}
        {section==='backup'&&<>
          <div className="settings-tile"><div><strong>Создать копию</strong><small>Сохранить все локальные данные в файл SQLite.</small></div>
            <Button disabled={busy} onClick={()=>void backup()}>Создать копию</Button></div>
          <div className="settings-tile"><div><strong>Восстановить из копии</strong><small>Текущая база будет сохранена в Backups перед заменой.</small></div>
            <Button ghost disabled={busy} onClick={()=>void selectRestore()}>Восстановить</Button></div>
          <div className="settings-tile"><div><strong>Автоматические копии</strong><small>Одна в сутки, хранятся последние семь.</small></div></div>
        </>}
        {section==='about'&&<div className="settings-tile"><div><strong>DetailingMax {info?.version}</strong><small>{info?.path}</small></div></div>}
      </div>
    </div>
    {toast&&<Toast>{toast}</Toast>}
    {restore&&<Modal open title="Восстановить резервную копию?" className="inventory-modal" onChange={open=>{if(!open&&!busy)setRestore(undefined)}}>
      <p>Текущая база будет сохранена отдельно. Приложение перезапустится с выбранной копией.</p>
      <div className="inventory-controls"><Button ghost disabled={busy} onClick={()=>setRestore(undefined)}>Отмена</Button><Button disabled={busy} onClick={()=>{
        setBusy(true);void preferences.restore(restore).then(()=>setRestore(undefined),e=>{setRestore(undefined);errorText(e)}).finally(()=>setBusy(false))
      }}>Восстановить</Button></div></Modal>}
  </div>
}
