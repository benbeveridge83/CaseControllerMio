function once(c,a,b){return c.split(a).length===2?c.replace(a,()=>b):c}

function updateEventDialog(source) {
  const start = source.indexOf('        {showEventWindow && (')
  const end = source.indexOf('        {resetEventTarget && (', start)
  if (start < 0 || end < 0) throw new Error('Calendar event dialog boundary changed')

  let dialog = source.slice(start, end)
  const replacements = [
    ["            <div\n              style={{", '            <div\n              className="mio-event-modal"\n              role="dialog"\n              aria-modal="true"\n              aria-labelledby="mio-event-dialog-title"\n              style={{'],
    ["                top: 70,\n", ''],
    ["                maxHeight: '86vh',\n                overflow: 'auto',\n", ''],
    ["              <div style={{ background: '#2f6584'", "              <div className=\"mio-event-heading\" style={{ background: '#2f6584'"],
    ["<strong>{editingEventId ? 'Edit Event' : 'Add Event'}</strong>", "<strong id=\"mio-event-dialog-title\">{editingEventId ? 'Edit Event' : 'Add Event'}</strong>"],
    ['<button type="button" onClick={closeEventWindow} style=', '<button type="button" aria-label="Close event" onClick={closeEventWindow} style='],
    ['              <form onSubmit={saveEvent} style={{ padding: 16 }}>', '              <form className="mio-event-form" onSubmit={saveEvent}>\n                <div className="mio-event-fields">'],
    ["                <div style={{ marginTop: 18, display: 'flex', justifyContent: 'space-between', gap: 10 }}>\n                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>\n                    {editingEventId && (\n                      <>", "                  {editingEventId && (\n                    <div style={{ marginTop: 18, display: 'flex', gap: 8, flexWrap: 'wrap' }}>"],
    ['                      </>\n                    )}\n                  </div>\n\n                  <div>\n                    <button type="button" onClick={closeEventWindow} disabled=', '                    </div>\n                  )}\n                </div>\n\n                <div className="mio-event-actions">\n                    <button type="button" onClick={closeEventWindow} disabled='],
    ['                  </div>\n                </div>\n              </form>', '                </div>\n              </form>'],
  ]

  for (const [before, after] of replacements) {
    const updated = once(dialog, before, after)
    if (updated === dialog) throw new Error(`Calendar event dialog markup changed near ${before.trim().split('\n')[0]}`)
    dialog = updated
  }

  return source.slice(0, start) + dialog + source.slice(end)
}

export default function mobileCalendar(){return{name:'mio-mobile-calendar',enforce:'pre',transform(source,id){if(!id.split('?')[0].replaceAll('\\\\','/').endsWith('/src/App.jsx'))return null
let c=source
const start=c.indexOf("        {page === 'calendar' && canOpenPage('calendar') && (")
const end=c.indexOf("\n        {page === 'need_to_set'",start)
if(start<0||end<0)throw Error('Mobile calendar page boundary changed')
let p=c.slice(start,end)
p=once(p,"            <h1>Calendar</h1>","            <div className=\"mio-page-title-row\"><h1>Calendar</h1></div>",'title')
p=once(p,"            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20, justifyContent: 'space-between', flexWrap: 'wrap' }}>","            <div className=\"mio-calendar-toolbar\" style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20, justifyContent: 'space-between', flexWrap: 'wrap' }}>",'toolbar')
p=once(p,"              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>","              <div className=\"mio-calendar-nav\" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>",'navigation')
p=once(p,"                <h2 style={{ margin: '0 20px' }}>","                <h2 className=\"mio-calendar-period\" style={{ margin: '0 20px' }}>",'period')
p=once(p,"                <label>\n                  Filter by user:","                <label className=\"mio-calendar-user-filter\">\n                  Filter by user:",'user filter')
p=once(p,"              <div style={{ display: 'flex', alignItems: 'center', gap: 0 }}>\n                {[\n                  ['month', 'Month'],","              <div className=\"mio-calendar-view-tabs\" style={{ display: 'flex', alignItems: 'center', gap: 0 }}>\n                {[\n                  ['month', 'Month'],",'view tabs')
p=once(p,"            {calendarView !== 'eventLists' ? (\n              <table border=\"1\" cellPadding=\"6\" style={{ borderCollapse: 'collapse', width: '100%', tableLayout: 'fixed' }}>","            {calendarView !== 'eventLists' ? (\n              <div className=\"mio-calendar-month-scroll\"><table className=\"mio-calendar-month\" border=\"1\" cellPadding=\"6\" style={{ borderCollapse: 'collapse', width: '100%', tableLayout: 'fixed' }}>",'month table')
p=once(p,"              </table>\n            ) : (","              </table></div>\n            ) : (",'month table close')
c=c.slice(0,start)+p+c.slice(end)
return{code:updateEventDialog(c),map:null}}}}
