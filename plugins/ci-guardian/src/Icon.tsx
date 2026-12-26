const paths = {
  shield:
    'M12 2 3.5 5.5V11c0 5 3 8.5 8.5 11 5.5-2.5 8.5-6 8.5-11V5.5Z M8 11.5l3 3 5-5.5',
  branch:
    'M6 3v12 M6 15a3 3 0 1 0 0 6 3 3 0 1 0 0-6 M18 9a3 3 0 1 0 0-6 3 3 0 1 0 0 6 M18 9c0 7-8 3-10 7',
  chat: 'M4 4h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H10l-6 4v-4H3V5a1 1 0 0 1 1-1Z M7 9h10 M7 13h6',
  check: 'M4 12l5 5L20 6',
  cross: 'M6 6l12 12M18 6 6 18',
  skip: 'M5 12h14',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 7v5l3 2',
  refresh: 'M20 9a8.5 8.5 0 1 0 0 7M20 3v6h-6',
  right: 'm9 6 6 6-6 6',
  left: 'm15 6-6 6 6 6',
  issue: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 11v2',
  metrics: 'M5 19v-6M12 19V5M19 19V9',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0 M15 15l6 6',
  warn: 'M12 3 2 20h20Z M12 9v4m0 3v.3',
};
export function Icon({
  name,
  size = 18,
}: {
  name: keyof typeof paths;
  size?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
