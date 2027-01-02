import type { SVGProps } from 'react'

// Drawn on a 24-unit grid. Short terminal strokes echo the folded page motif.
const paths = {
  calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4m10-4v4M3 10h18M7.5 14h1m3 0h1m3 0h1m-9 3.5h1m3 0h1',
  workbench: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  share: 'M8 11l8-5M8 13l8 5M8 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM22 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM22 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  bold: 'M6 4h7a4 4 0 0 1 0 8H6zM6 12h8a4 4 0 0 1 0 8H6z',
  italic: 'M10 4h9M5 20h9M14.5 4l-5 16',
  underline: 'M6 4v7a6 6 0 0 0 12 0V4M4 21h16',
  strike: 'M18 7c-.5-2-2.5-3.5-6-3.5S6 5 6 7.5c0 1.1.5 2 1.5 2.5M4 12h16m-4 2c1.4.8 2 1.6 2 3 0 2-2.3 3.5-6 3.5S6 19 5.5 17',
  highlight: 'M14 3l7 7-9 9-7-7zM6 13l-3 5 3 3 5-3M11 21h10',
  cut: 'M9 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0M9 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 9l12 11M8 15l12-11',
  paste: 'M9 5H5v16h14V5h-4M9 3h6v4H9zM9 12h6m-6 4h4',
  select: 'M3 7V3h4m10 0h4v4M3 17v4h4m10 0h4v-4M8 8h8v8H8z',
  type: 'M2 18 7.5 5 13 18M4 14h7M15.5 12c6-3 6 0 6 2v4m0-4c-9 0-7 7 0 3',
  math: 'M19 4H5l8 8-8 8h14M19 4v3m0 13v-3',
  print: 'M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6zM17 11h1',
  archive: 'M3 4h18v5H3ZM5 9v11h14V9m-9 4h4',
  undo: 'M8 4 2 10l6 6M2 10h12a7 7 0 0 1 7 7v2',
  redo: 'M16 4l6 6-6 6m6-6H10a7 7 0 0 0-7 7v2',
  computer: 'M3 4h18v13H3zM12 17v4M7 21h10',
  person: 'M16 7a4 4 0 1 0-8 0 4 4 0 0 0 8 0ZM4 21a8 7.5 0 0 1 16 0Z',
  synced: 'M8 18H6a4.3 4.3 0 0 1-.4-8.6A7 7 0 0 1 19 9a4.5 4.5 0 0 1 1.6 8.5M10 16l3 3 5-6',
  offline: 'M7 17H6a4 4 0 0 1-.6-8M10 5a7 7 0 0 1 9 4q5 2 2.5 7M2 2l20 20',
  expandAll: 'M3 7h14v14H3ZM7 3h14v14M7 14h6M10 11v6',
  collapse: 'M3 7h14v14H3ZM7 3h14v14M7 14h6',
  md: 'M2 5h20v14H2ZM6 15V9l3 4 3-4v6M17 9v6m-2-2 2 2 2-2',
  find: 'M17.7 10.1a7.2 7.2 0 1 1-14.4 0 7.2 7.2 0 0 1 14.4 0ZM15.5 15.5l5.7 5.6M6.8 9a4 4 0 0 1 3-2.7',
  page: 'M5 3.2Q5 2.5 6 2.5h8.3L19 7v13.4q0 1-1 1H6q-1 0-1-1ZM14 3v4.6h4.4M8.6 11h6.8m-6.8 4h5',
  book: 'M5 5.4Q5 3 7.6 3H19v15H7.6Q5 18 5 20q0 1.3 2.6 1.3H19M5 5v15M8.5 3v15M12 7h4M17.5 18v3',
  up: 'M12 21V3M4 11l8-8 8 8',
  refresh: 'M20 10a8.2 8.2 0 1 0-1 6M20 4v6h-6',
  folder: 'M2 6q0-1.5 1.5-1.5H9l2.4 2.6h8.9q1.4 0 1.4 1.4V18q0 1.5-1.5 1.5H3.5Q2 19.5 2 18ZM2 10h19',
  recent: 'M3.6 9a8.7 8.7 0 1 1 .6 7M3 4v5.7h5.4M12 6.8v5.5l3.7 2.3',
  star: 'M12 2.5l2.85 6.22 6.8.75-5.06 4.65 1.35 6.7L12 17.5l-6 3.32 1.4-6.7-5-4.65 6.7-.75Z',
  tags: 'M3 4q0-1 1-1h8.5l9 9-9.5 9.5-9-9ZM9.5 8A1.5 1.5 0 1 1 6.5 8a1.5 1.5 0 1 1 3 0Z',
  plus: 'M4 12h16M12 4v16',
  new: 'M19 12v7a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V6Q3.5 4.5 5 4.5h7M18.5 2 22 5.5l-10 10-4.4 1 1-4.4ZM16 5l3.2 3.2',
  library: 'M3 4h4v16H3ZM10 4v16M14 5l4-1 3.5 15-4 1ZM4 8h2m10 1 3-.8',
  left: 'M14.7 5 7.6 12l7.1 7',
  right: 'M9.3 5l7.1 7-7.1 7',
  disclosure: 'M8 3.5 15.5 11Q16.5 12 15.5 13L8 20.5',
  panel: 'M3.8 4h16.4Q22 4 22 6v12q0 2-1.8 2H3.8Q2 20 2 18V6Q2 4 3.8 4ZM9 4v16M5 8h1m-1 4h1',
  outline: 'M3 5h2m3 0h13M6 12h2m3 0h10M3 19h2m3 0h11',
  code: 'M7 6 1.8 12 7 18M17 6l5.2 6-5.2 6M14.2 3l-4.4 18',
  pen: 'M3 20.8 4.6 15 17 2.7l4.4 4.4L9 19.5ZM5 15l4 4M14.5 5.5l4 4M13 21h8',
  eyeOff: 'M3 3l18 18M9.5 5.3Q10.7 5 12 5c6.5 0 10 7 10 7s-1 2-3 3.8M6 6.8C3.4 8.8 2 12 2 12s3.5 7 10 7q2.7 0 4.8-1.4M10 10a3 3 0 0 0 4 4',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  more: 'M4 11a1 1 0 1 0 .01 0M12 11a1 1 0 1 0 .01 0M20 11a1 1 0 1 0 .01 0',
  close: 'M5 5l14 14M19 5 5 19',
  split: 'M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2Z M12 6v15M15 9l4-1m-4 5 4-1',
  moon: 'M19.7 15.6A9.1 9.1 0 0 1 8.5 3.5a9.2 9.2 0 1 0 11.2 12.1ZM17 3v6m-3-3h6',
  sun: 'M17 12a5 5 0 1 0-10 0 5 5 0 0 0 10 0ZM12 1v3m0 16v3M1 12h3m16 0h3M4.4 4.4l2 2m11.2 11.2 2 2M4.4 19.6l2-2M17.6 6.4l2-2',
  globe: 'M21 12a9 9 0 1 0-18 0 9 9 0 1 0 18 0ZM12 3c-6 4-6 14 0 18 6-4 6-14 0-18M3 12h18',
  lock: 'M5 10h14v11H5ZM8 10V7a4 4 0 1 1 8 0v3M12 14.3v2.6',
  import: 'M12 2v13m-5-5 5 5 5-5M3 14v6h18v-6',
  export: 'M12 16V3M7 8l5-5 5 5M3 14v6h18v-6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 20h16',
  save: 'M3 3h14l4 4v14H3ZM7 3v6h9V3M7 21v-7h10v7',
  check: 'M3 12.7l5.5 5.4L21 5.8',
  alert: 'M10.2 4.2a2 2 0 0 1 3.6 0l7.5 13.6a2 2 0 0 1-1.8 3H4.5a2 2 0 0 1-1.8-3ZM12 9.2v4.4m0 2.8v.1',
  copy: 'M3 15V3h12M8 8h13v13H8Z',
  link: 'M9 7l3-3a5.6 5.6 0 0 1 8 8l-3 3M7 9l-3 3a5.6 5.6 0 0 0 8 8l3-3M8 16l8-8',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
  apps: 'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',
  enter: 'M13 3h7v18h-7M2 12h13m-5-5 5 5-5 5',
  loader: 'M21 12a9 9 0 1 1-8-9',
  focus: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M8 12h8',
  image: 'M2 4h20v16H2ZM2 17l6-6 4 4 3-3 7 7M17 8a1.4 1.4 0 1 0 0 .1Z',
  task: 'M20 12v8H4V4h11M8 11l4 4 9-11',
  table: 'M2 4h20v16H2ZM2 9h20M2 14.5h20M9 9v11',
  format: 'M4 7V4h16v3M12 4v16M8 20h8',
  back: 'M21 12H3m7-7-7 7 7 7',
}
export type Glyph = keyof typeof paths
export function Ink({
  name,
  size = 17,
  ...props
}: Omit<SVGProps<SVGSVGElement>, 'name'> & { name: Glyph; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.62"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d={paths[name]} />
    </svg>
  )
}
function symbol(name: Glyph) {
  return (props: Omit<Parameters<typeof Ink>[0], 'name'>) => <Ink name={name} {...props} />
}
export const FileText = symbol('page'),
  Lock = symbol('lock'),
  Search = symbol('find'),
  Copy = symbol('copy'),
  Link = symbol('link'),
  LayoutGrid = symbol('apps'),
  LoaderCircle = symbol('loader'),
  LogIn = symbol('enter')
