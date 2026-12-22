/** Travel time bands. One hue, darkest nearest, so it reads without a key. */
export const BANDS = [
  { upTo: 2, label: 'Under 2 h', colour: '#2a0a4a' },
  { upTo: 4, label: '2 to 4 h', colour: '#471a76' },
  { upTo: 6, label: '4 to 6 h', colour: '#642d9c' },
  { upTo: 9, label: '6 to 9 h', colour: '#824db8' },
  { upTo: 12, label: '9 to 12 h', colour: '#a072cf' },
  { upTo: Infinity, label: 'Over 12 h', colour: '#be9ce2' },
];

export const bandOf = (hours: number) => BANDS.findIndex((band) => hours < band.upTo);
