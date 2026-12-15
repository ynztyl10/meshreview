// Small line icons, drawn on a 24 unit grid.
const geometry = {
  folder:'M3 19V5h7l2 3h9v3M3 19l3-8h16l-3 8Z',
  compare:'M12 2v20M8 5H3v14h5m8 0h5V5h-5',
  export:'M4 15v5h16v-5M12 15V3m-5 5 5-5 5 5',
  import:'M4 15v5h16v-5M12 3v12m-5-5 5 5 5-5',
  cube:'m12 2 9 5v10l-9 5-9-5V7Zm0 10 9-5m-9 5L3 7m9 5v10',
  fit:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6M8 8h8v8H8z',
  reset:'M3 4v6h6M3.7 10a8.5 8.5 0 1 1 .4 6',
  cursor:'M4 3l6 18 2.7-7.4L20 11Z',
  pin:'M19.5 10c0 5-7.5 12-7.5 12S4.5 15 4.5 10a7.5 7.5 0 1 1 15 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  search:'M17.5 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM15.5 15.5 21 21',
  plus:'M12 4v16M4 12h16',
  image:'M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M15 8h1',
  check:'m4 13 5 5L20 6',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9.5 9a2.5 2.5 0 1 1 4 2c-1.5 1-1.5 1.7-1.5 2.5M12 17h.01',
  x:'m6 6 12 12M6 18 18 6',
  out:'M3 7h11v13H3zM11 13l10-10M15 3h6v6',
  back:'M10 5 3 12l7 7M4 12h17',
  copy:'M9 9h12v12H9zM15 6V3H3v12h3',
  trash:'M3 6h18m-12 0V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7'
}
export function icon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  for(const [key,value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','aria-hidden':'true',
    'stroke-linecap':'round','stroke-linejoin':'round','stroke-width':'1.65'}))svg.setAttribute(key,value)
  const p=document.createElementNS(svg.namespaceURI,'path')
  p.setAttribute('d',geometry[name]);svg.append(p)
  return svg
}
document.querySelectorAll('[data-icon]').forEach(el=>el.prepend(icon(el.dataset.icon)))
