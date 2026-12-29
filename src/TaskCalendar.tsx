import { useEffect, useId, useRef, useState } from 'react'
import { Ink } from './Ink'

type Props = {
  day: string
  today: string
  marked: Set<string>
  disabled: boolean
  choose: (day: string) => void
}

export function TaskCalendar({ day, today, marked, disabled, choose }: Props) {
  const id = useId()
  const anchor = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const [month, setMonth] = useState(day.slice(0, 7))
  const [yearText, setYearText] = useState(month.slice(0, 4))
  const first = new Date(month + '-01T12:00:00')
  const offset = (first.getDay() + 6) % 7
  const days = Array.from({ length: 42 }, (_, index) => {
    const d = new Date(first)
    d.setDate(1 + index - offset)
    return { key: d.toLocaleDateString('sv-SE'), date: d.getDate(), valid: d.getFullYear() >= 1 && d.getFullYear() <= 9999 }
  })

  function position() {
    const panel = popup.current
    if (!panel || !anchor.current || !panel.matches(':popover-open')) return
    const box = anchor.current.getBoundingClientRect()
    panel.style.left = Math.max(8, Math.min(box.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 8)) + 'px'
    panel.style.top = Math.max(8, Math.min(box.bottom + 5, innerHeight - panel.offsetHeight - 8)) + 'px'
  }
  useEffect(() => {
    window.addEventListener('resize', position)
    return () => window.removeEventListener('resize', position)
  }, [])

  function browse(value: string) {
    setYearText(value.slice(0, 4))
    setMonth(value.slice(0, 7))
  }
  function move(delta: number) {
    const next = new Date(first)
    next.setMonth(first.getMonth() + delta)
    browse(next.toLocaleDateString('sv-SE'))
  }
  function select(value: string) {
    popup.current?.hidePopover()
    choose(value)
    anchor.current?.focus({ preventScroll: true })
  }

  return <>
    <button ref={anchor} className="wb-date-trigger" popoverTarget={id} disabled={disabled}
      title="选择日期" aria-label="展开日历" onClick={() => browse(day)}>
      <Ink name="calendar" size={17}/>
    </button>
    <div id={id} ref={popup} popover="auto" role="dialog" aria-label="待办日历" className="wb-calendar"
      onToggle={position}>
      <div className="wb-month">
        <button aria-label="上个月" disabled={month === '0001-01'} onClick={() => move(-1)}><Ink name="left" size={15}/></button>
        <input aria-label="年份" inputMode="numeric" maxLength={4} value={yearText}
          onFocus={e => e.currentTarget.select()}
          onChange={e => {
            const value = e.target.value.replace(/\D/g, '')
            setYearText(value)
            if (value.length === 4 && +value > 0) setMonth(value + month.slice(4))
          }}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
          onBlur={() => browse((+yearText ? yearText.padStart(4,'0') : month.slice(0,4)) + month.slice(4))}/>
        年
        <select aria-label="月份" value={month.slice(5)} onChange={e => setMonth(month.slice(0, 5) + e.target.value)}>
          {Array.from({length: 12}, (_, i) => <option key={i} value={String(i+1).padStart(2,'0')}>{i+1}月</option>)}
        </select>
        <button aria-label="下个月" disabled={month === '9999-12'} onClick={() => move(1)}><Ink name="right" size={15}/></button>
      </div>
      <div className="wb-month-grid">
        {Array.from('一二三四五六日', label => <span key={label}>{label}</span>)}
        {days.map(d => <button key={d.key} aria-label={d.key} aria-pressed={day === d.key}
          aria-current={d.key === today ? 'date' : undefined} data-outside={!d.key.startsWith(month) || undefined}
          data-marked={marked.has(d.key) || undefined} disabled={!d.valid} onClick={() => select(d.key)}>
          {d.date}
        </button>)}
      </div>
      <button className="wb-today" onClick={() => select(today)}>回到今天</button>
    </div>
  </>
}
