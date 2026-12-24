// Small pictures for buttons, in the same chunky pixels as the font.

const GLYPHS = {
  soundOn: ['...#.....', '..##..#..', '####...#.', '####.#.#.', '####.#.#.', '####.#.#.', '####...#.', '..##..#..', '...#.....'],
  soundOff: ['...#.....', '..##.....', '####.#..#', '####.#..#', '####..##.', '####..##.', '####.#..#', '..##.#..#', '...#.....'],
  screen: ['###...###', '#.......#', '#.......#', '.........', '.........', '.........', '#.......#', '#.......#', '###...###'],
  pause: ['.........', '.###.###.', '.###.###.', '.###.###.', '.###.###.', '.###.###.', '.###.###.', '.###.###.', '.........'],
  menu: ['.........', '.#######.', '.#######.', '.........', '.#######.', '.........', '.#######.', '.#######.', '.........'],
  aim: ['....#....', '..#####..', '.#..#..#.', '.#.....#.', '###.#.###', '.#.....#.', '.#..#..#.', '..#####..', '....#....'],
} as const;

export type GlyphName = keyof typeof GLYPHS;

export function Glyph({ name, className = '' }: { name: GlyphName; className?: string }) {
  const squares = GLYPHS[name].flatMap((row, y) => [...row].flatMap((c, x) => (c === '#' ? [`M${x} ${y}h1v1h-1z`] : [])));
  return (
    <svg viewBox="0 0 9 9" className={className} aria-hidden shapeRendering="crispEdges">
      <path fill="currentColor" d={squares.join('')} />
    </svg>
  );
}
