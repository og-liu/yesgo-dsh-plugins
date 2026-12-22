const paths = {
  check: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM7.5 12l3 3 6-6',
  alert: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 7v6m0 4v-.5',
  market: 'M3 10v10h18V10M2 10l3-6h14l3 6c0 4-5 4-5 0 0 4-5 4-5 0 0 4-5 4-5 0 0 4-5 4-5 0ZM9 20v-5h6v5',
  staff:
    'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12.5 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M16 4a3 3 0 0 1 0 6m1 4q5 0 5 6',
  plugin: 'M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  mine: 'M10 3q0 8 8 8-8 0-8 9 0-9-8-9 8 0 8-8ZM19 2v5m-2.5-2.5h5M19 16v6m-3-3h6',
  data: 'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  sync: 'M4 12a8 8 0 0 1 13.7-5.6L20 8.6M20 4v5h-5M20 12a8 8 0 0 1-13.7 5.6L4 15.4M4 20v-5h5',
  download: 'M12 3v12m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  copy: 'M8 10a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2ZM4 16a2 2 0 0 1-1-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 1',
  folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
  chevron: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  edit: 'M14.5 5.5l4 4M4 16 17 3a2.8 2.8 0 0 1 4 4L8 20l-5 1 1-5ZM13 21h8',
  remove: 'M3 6h18M9 6V3h6v3M5 6l1 14q0 1 1 1h10q1 0 1-1l1-14M10 10v7m4-7v7',
  bag: 'M4 7h16l1 14H3L4 7ZM8 9V6a4 4 0 0 1 8 0v3M9 14l2 2 4-4',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  document: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6ZM14 2v6h6M8 12h8m-8 4h5',
  close: 'M6 6l12 12M6 18 18 6',
  plus: 'M12 4v16M4 12h16',
  brand: 'M12 3a9 9 0 0 0 0 18c4 0-1-6 4-6h1c7 0 4-12-5-12ZM7 11h.3M10 7.5h.3M15 8h.3M17.5 11h.3',
  box: 'M3 7l9-4 9 4v10l-9 4-9-4V7Zm0 0 9 4 9-4M12 11v10',
  preview: 'M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM10 7.5v6l5-3-5-3ZM12 18v3m-4 0h8',
}
export function Icon({ name = 'market', size = 17 }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}
