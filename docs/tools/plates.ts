// Original, illustrative botanical plates. Local SVG paths only, never identification evidence.
const colors = [
  ['#e5bc9b', '#123e32', '#73a46c', '#efb6bf'],
  ['#b4c3aa', '#214935', '#688957', '#fffced'],
  ['#ecd6ae', '#382b32', '#a34452', '#eead85'],
  ['#b1c6b1', '#102d25', '#31664e', '#dcecc6'],
  ['#d4dfc4', '#21532b', '#87ad43', '#b3c779'],
  ['#ebc39d', '#204538', '#68894f', '#c5d594'],
  ['#d0c5ab', '#17242b', '#345042', '#fcf7d1'],
  ['#b3ccc7', '#1a4938', '#7ba64e', '#ee9b93'],
]
export function plate(i: number) {
  const [paper, shade, light, accent] = colors[i]
  const heart = [2, 3, 5, 6].includes(i)
  const leaf =
    i === 4
      ? 'M0 0a60 60 0 1 0 .01 0Z'
      : heart
      ? 'M0 -18C-44 20 -91 -31 -46 -90Q-17 -122 0 -159Q14 -127 45 -90C91 -31 44 20 0 -18Z'
      : 'M0 0C-53 -39 -39 -119 0 -159C38 -123 58 -49 0 0Z'
  const repeat = (n: number, fn: (j: number) => string) => Array.from({ length: n }, (_, j) => fn(j)).join('')
  const foliage = repeat(i === 1 ? 5 : 9, (j) => {
    const angle = [-58, 54, -19, 26, -76, 73, -40, 43, 3][j]
    const height = i === 1 ? 92 : 128
    return `<g transform="translate(260 375) rotate(${angle})">
 <path d="M0 0Q12 -46 0 -${height + 12}" stroke="${shade}" stroke-width="5" fill="none"/>
 <g transform="translate(0 -${height}) scale(${1.1 - j * 0.044})">
 <use href="#blade" fill="url(#green)" stroke="${shade}" stroke-width="1.6"/>
 <g clip-path="url(#cut)" fill="none" stroke="${accent}" stroke-width="${
      i === 3 || i === 6 ? 2.4 : 1.3
    }" opacity="${[3, 6, 7].includes(i) ? 0.88 : 0.5}">
 ${
   i === 4
     ? repeat(13, (n) => `<path transform="rotate(${(n * 360) / 13} 0 -60)" d="M0 -60Q-6 -90 0 -119"/>`)
     : '<path d="M0 0Q4 -72 0 -154"/>' +
       repeat(7, (n) =>
         [-1, 1]
           .map(
             (sign) =>
               `<path transform="translate(0 ${-18 - n * 16}) scale(${sign} 1)" d="M1 0 Q30 -5 54 -35"/>${
                 i === 7 ? '<path d="M6 -5 Q19 -7 25 -20" stroke="#132e23" stroke-width="7"/>' : ''
               }`
           )
           .join('')
       )
 }
 </g></g></g>`
  })
  const flowers =
    i === 1
      ? `<path d="M260 374Q163 9 386 117" stroke="#486039" stroke-width="5" fill="none"/>` +
        repeat(
          6,
          (j) =>
            `<g transform="translate(${[231, 275, 334, 388, 294, 353][j]} ${
              [175, 111, 76, 116, 175, 152][j]
            }) rotate(${j * 33})">${repeat(
              5,
              (k) =>
                `<ellipse cy="-16" rx="18" ry="24" transform="rotate(${
                  72 * k
                })" fill="#fffced" stroke="#e3dacc"/>`
            )}<circle r="9" fill="#cf863a"/><circle cy="5" r="5" fill="#952d54"/></g>`
        )
      : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="520" viewBox="0 0 520 520">
 <defs><linearGradient id="green" x2="1" y2="0.4"><stop stop-color="${light}"/><stop offset=".51" stop-color="${shade}"/><stop offset="1" stop-color="${light}"/></linearGradient><path id="blade" d="${leaf}"/><clipPath id="cut"><use href="#blade"/></clipPath></defs>
 <rect width="520" height="520" fill="${paper}"/><circle cx="212" cy="152" r="198" fill="#fffbe2" opacity=".35"/><path fill="#fff" opacity=".18" d="M0 390H520V520H0Z"/><ellipse cx="273" cy="459" rx="139" ry="14" fill="#24352d" opacity=".16"/>
 <g transform="translate(36 18) scale(.86 .91)">${foliage}${flowers}</g>
 <path d="M169 359H350L331 448Q260 473 189 448Z" fill="#ad593a"/><path d="M174 365H260V459L189 448Z" fill="#cb7851"/><rect x="160" y="353" width="198" height="24" rx="6" fill="#df9169"/><path stroke="#f1b385" stroke-width="3" d="M172 360H344"/></svg>`
}
