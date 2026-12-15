// Dune: Part Three: auditorium ranking and IMAX seat zones, read by ../app/app.js.
//
// rank   1 = best room for this film. Order: IMAX 70mm film (full 1.43 frame), then GT laser (1.43),
//        then 1.90 digital IMAX by projector (laser before xenon) and screen size, then UltraAVX.
// imax / ultraavx: which entry applies depends on the showtime's experience (VIP, Regular etc. get none).
// zone   IMAX rooms only; UltraAVX keeps the site's two-thirds-back rule. Rows are seat-label letters.
//        from: first row that is not too close; best: the rows to aim for; to: last row that still feels big.
//        A seat is "good" when its row is from..to and it sits in the middle of the row (latTol, share of the
//        half-width, default 0.5 = middle half). One row ahead of `from`, or a row or two behind `to`, rates OK.
//        near: [first row, last best row] used when the page's Rows control is set to Closer: the closest rows
//        where the middle of the picture stays within about 32 degrees of eye level (more immersion, more neck).
//
// Screens: r/imax community IMAX sheet (github.com/r-imax/imaxguide, synced 2026-12-15), W x H in metres.
// Rows: first row where the middle of the picture is no more than 25 degrees above eye level (the UNIC
// cinema design limit for a front row), worked out from each room's Cineplex seat map, its screen size and
// cautious geometry (front row about a quarter of a screen width away, about 1.1 m between rows), and only in
// the raised section behind any cross-aisle. A row closer is often fine; these are the rows we're sure of.
window.ROOMS = {
  7420: { imax: { rank: 1, what: 'IMAX 70mm film, 1.43 frame', screen: '21.5 × 16.1 m', zone: { from: 'F', best: ['G', 'H'], to: 'J', near: ['D', 'E'] } } },
  7408: { imax: { rank: 2, what: 'IMAX 70mm film, 1.43 frame', screen: '21.8 × 16.1 m', zone: { from: 'F', best: ['G', 'H'], to: 'J', near: ['D', 'E'] } } },
  7402: { imax: { rank: 3, what: 'IMAX GT laser, 1.43 frame', screen: '23.8 × 18.3 m', zone: { from: 'G', best: ['H', 'J'], to: 'L', near: ['D', 'E'] } } },
  7123: { imax: { rank: 4, what: 'IMAX laser, 1.90 frame', screen: '18.8 × 10.5 m', zone: { from: 'B', best: ['C', 'E'], to: 'H', near: ['A', 'B'] } } },
  7298: { imax: { rank: 5, what: 'IMAX xenon, 1.90 frame', screen: '20.0 × 11.1 m', zone: { from: 'E', best: ['F', 'H'], to: 'J', near: ['E', 'F'] } } },
  7213: { imax: { rank: 6, what: 'IMAX xenon, 1.90 frame', screen: '18.7 × 10.3 m', zone: { from: 'C', best: ['D', 'F'], to: 'H', near: ['A', 'B'] } } },
  7130: { imax: { rank: 7, what: 'IMAX xenon, 1.90 frame', screen: '16.9 × 9.0 m', zone: { from: 'F', best: ['F', 'H'], to: 'I', near: ['F', 'G'] } } },
  7122: { imax: { rank: 8, what: 'IMAX xenon, 1.90 frame', screen: '16.4 × 9.1 m', zone: { from: 'F', best: ['G', 'I'], to: 'J', near: ['C', 'D'] } } },
  7400: { imax: { rank: 9, what: 'IMAX xenon, 1.90 frame', screen: null, zone: { from: 'B', best: ['B', 'D'], to: 'E', near: ['B', 'C'] } } },
  7253: { imax: { rank: 10, what: 'IMAX xenon, 1.90 frame', screen: null, zone: { from: 'B', best: ['C', 'E'], to: 'F', near: ['A', 'B'] } } },
  7406: { ultraavx: { rank: 11, what: 'UltraAVX, Dolby Atmos' } },
  7404: { ultraavx: { rank: 12, what: 'UltraAVX, Dolby Atmos' } },
  7260: { ultraavx: { rank: 13, what: 'UltraAVX, laser' } },
  7405: { ultraavx: { rank: 14, what: 'UltraAVX, laser' } },
  7411: { ultraavx: { rank: 15, what: 'UltraAVX' } },
};
