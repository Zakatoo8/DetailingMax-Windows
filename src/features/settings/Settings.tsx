import { Statistics } from '../payments/Statistics'
import { LegacyImport } from './LegacyImport'
import { useEffect,useState,type FormEvent } from 'react'
import { useCloseDraft } from '../../app/app-close'
import { Button,Field,Segmented,Toast,Toggle, type Tab } from '../../components/ui'
import { Dropdown } from '../../components/ui/Dropdown'
import { getSetting,setSetting } from '../../db/settings'
import { cleanUserName, userNameLimit, validUserName } from '../../lib/user-name'
import { ServiceSettings } from '../inventory/Inventory'
import { ru } from '../../i18n/ru'
import { About } from './About'
import { BackupSettings } from './BackupSettings'
import './settings.css'

export type ThemePreference='system'|'light'|'dark'
export type Section='appearance'|'services'|'statistics'|'backup'|'about'
export type SettingsProps={theme:ThemePreference;onTheme:(theme:ThemePreference)=>void;reduced:boolean;onReduced:(value:boolean)=>void}
const sections:Record<Section,string>={appearance:'Внешний вид',services:'Услуги и цены',statistics:'Статистика',backup:'Резервная копия',about:'О приложении'}
const themes=['Системная','Светлая','Тёмная'] as const
const themeValues:ThemePreference[]=['system','light','dark']
const tabs:Record<Tab,string>={cars:'Автомобили',calendar:'Календарь',goods:'Товары',clients:'Клиенты',settings:'Настройки'}

export function Settings({theme,onTheme,reduced,onReduced,target,onTargetHandled,onDiagnostics}:SettingsProps&{target?:Section;onTargetHandled:()=>void;onDiagnostics:()=>void}){
  const [section,setSection]=useState<Section>(target??'appearance')
  const [name,setName]=useState('')
  const [threshold,setThreshold]=useState('2')
  const [startup,setStartup]=useState('cars')
  const [error,setError]=useState('')
  const [toast,setToast]=useState('')
  const [initial,setInitial]=useState<{name:string;threshold:string}>()
  const [savingName,setSavingName]=useState(false)
  const [savingThreshold,setSavingThreshold]=useState(false)
  const nameDraft=useCloseDraft({
    id:'settings:name',ready:!!initial,busy:savingName,dirty:!!initial&&name!==initial.name,
    read:()=>name,restore:setName,
  })
  const thresholdDraft=useCloseDraft({
    id:'settings:threshold',ready:!!initial,busy:savingThreshold,dirty:!!initial&&threshold!==initial.threshold,
    read:()=>threshold,restore:setThreshold,
  })
  useEffect(()=>{
    let alive=true
    Promise.all([getSetting('user_name'),getSetting('stock_threshold'),getSetting('startup_tab')])
      .then(([name,threshold,startup])=>{
        if(!alive)return
        setInitial({name:name??'',threshold:threshold??'2'})
        setName(name??'');setThreshold(threshold??'2');setStartup(startup??'cars')
      },()=>{if(alive)setError('Не удалось загрузить настройки.')})
    return()=>{alive=false}
  },[])
  useEffect(()=>{if(target){setSection(target);onTargetHandled()}},[target,onTargetHandled])
  useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(''),2400);return()=>clearTimeout(timer)},[toast])
  async function saveValue(key:string,value:string){await setSetting(key,value);setToast('Настройки сохранены')}
  function errorText(cause:unknown){setError(typeof cause==='string'?cause:'Не удалось выполнить действие.')}
  async function saveName(event:FormEvent){
    event.preventDefault();setError('')
    if(!validUserName(name.trim())){setError(ru.ownerNameError);return}
    setSavingName(true)
    try {
      await saveValue('user_name',name.trim());await nameDraft.clear()
      setInitial(previous=>previous&&{...previous,name})
    } catch(e){errorText(e)} finally {setSavingName(false)}
  }
  async function saveThreshold(event:FormEvent){
    event.preventDefault()
    setSavingThreshold(true)
    try {
      await saveValue('stock_threshold',threshold);await thresholdDraft.clear()
      setInitial(previous=>previous&&{...previous,threshold})
    } catch(e){errorText(e)} finally {setSavingThreshold(false)}
  }
  return <div className="settings-page"><h1>Настройки</h1>
    <div className="settings-columns"><nav aria-label="Разделы настроек">{Object.entries(sections).map(([key,label])=>
      <button key={key} aria-current={section===key?'page':undefined} onClick={()=>{setSection(key as Section);setError('')}}>{label}</button>)}</nav>
      <div className="settings-body" key={section}>
        <div className="list-feedback">{error&&<p role="alert" className="order-error">{error}</p>}</div>
        {section==='appearance'&&<>
          <div className="settings-tile"><strong>Тема</strong><Segmented options={themes} value={themes[themeValues.indexOf(theme)]} label="Тема приложения"
            onChange={value=>onTheme(themeValues[themes.indexOf(value as typeof themes[number])])}/></div>
          <form className="settings-tile" onSubmit={saveName}><Field label={ru.askName} autoComplete="off" maxLength={userNameLimit}
            disabled={!initial||savingName} value={name} onChange={event=>{nameDraft.resume();setName(cleanUserName(event.target.value))}}/>
            <Button type="submit" disabled={!initial||savingName}>Сохранить имя</Button>{nameDraft.notice}</form>
          <div className="settings-tile"><div><strong>{ru.settingsCopy.reducedMotion}</strong><small>{ru.settingsCopy.reducedMotionDetail}</small></div>
            <Toggle label={ru.settingsCopy.reducedMotion} checked={reduced} onChange={onReduced} />
          </div>
          <div className="settings-tile"><strong>Экран при запуске</strong>
            <Dropdown label="Экран при запуске" value={startup} options={Object.entries(tabs).map(([value,label])=>({value,label}))}
              onChange={value=>{setStartup(value);void saveValue('startup_tab',value).catch(errorText)}}/>
          </div>
          <form className="settings-tile" onSubmit={saveThreshold}>
            <Field label="Стандартный порог «Мало»" min="0" step="1" required type="number" disabled={!initial||savingThreshold}
              value={threshold} onChange={e=>{thresholdDraft.resume();setThreshold(e.target.value)}}/>
            <Button ghost type="submit" disabled={!initial||savingThreshold}>Сохранить порог</Button>{thresholdDraft.notice}</form>
        </>}
        {section==='services'&&<ServiceSettings/>}
        {section==='statistics'&&<Statistics/>}
        {section==='backup'&&<><BackupSettings/><LegacyImport/></>}
        {section==='about'&&<About onDiagnostics={onDiagnostics}/>}
      </div>
    </div>
    {toast&&<Toast>{toast}</Toast>}
  </div>
}
