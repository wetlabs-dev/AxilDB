import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile, unlink } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import {
  canBrowseWishlist,
  filterWishlist,
  wishlistFilters,
  wishlistPriceRange,
  defaultWishlistPublicSettings,
  type WishlistEntry,
} from '../lib/wishlist'
import { wishlistPdf, wishlistPdfLimit, type ShoppingItem } from '../lib/wishlist-pdf'

const visitor = { collectionVisibility: 'PRIVATE', acquisitionVisibility: 'PUBLIC' }
assert(!canBrowseWishlist(visitor))
assert(canBrowseWishlist({ ...visitor, collectionVisibility: 'PUBLIC' }))
const viewer = {
  ...visitor,
  acquisitionVisibility: 'PRIVATE',
  membershipStatus: 'ACTIVE',
  membershipRole: 'VIEWER',
}
assert(!canBrowseWishlist(viewer))
assert(canBrowseWishlist({ ...viewer, acquisitionVisibility: 'MEMBERS' }))
assert(canBrowseWishlist({ ...viewer, membershipRole: 'LOGGER' }))
assert(!canBrowseWishlist({ ...viewer, membershipStatus: 'SUSPENDED', membershipRole: 'MANAGER' }))
assert(canBrowseWishlist({ ...visitor, userRole: 'SERVER_ADMIN' }))
const hidden = defaultWishlistPublicSettings
const privateFilter = {
  priority: '5',
  owned: 'yes',
  tag: 'tag',
  size: 'private',
  locationType: 'office',
  sort: 'price',
}
assert.deepEqual(wishlistFilters(privateFilter, hidden), { sort: 'name' })
assert.deepEqual(wishlistFilters(privateFilter), privateFilter)
const target = {
  id: '1',
  genus: 'Hoya',
  species: 'australis',
  aliases: [],
  desiredSpecimenSize: 'private',
  acquisitionStatus: 'WISHLIST',
} as unknown as WishlistEntry
const fulfilled = { ...target, id: '2', acquisitionStatus: 'FULFILLED' as const }
assert.equal(filterWishlist([target], { q: 'private' }, hidden).length, 0)
assert.deepEqual(filterWishlist([target, fulfilled], { q: 'private', status: 'ACTIVE' }), [target])
assert.deepEqual(filterWishlist([target, fulfilled], { status: 'FULFILLED' }), [fulfilled])
assert.deepEqual(filterWishlist([target, fulfilled], { q: 'hoya' }), [target, fulfilled])
const zero = { observedPrice: 0, currency: 'CAD' }
assert.equal(wishlistPriceRange([{ observedPrice: null, currency: 'USD' }]), null)
assert.deepEqual(wishlistPriceRange([zero]), { low: 0, high: 0, currency: 'CAD' })
assert.equal(wishlistPriceRange([zero, { observedPrice: 1, currency: 'USD' }]), null)

const priced = (currency: string, observedPrice: number | null) =>
  ({ ...target, plantObservations: [{ currency, observedPrice }] } as unknown as WishlistEntry)
const usd = priced('USD', 1)
const cad = priced('CAD', 20)
const unknown = priced('CAD', null)
assert.deepEqual(filterWishlist([unknown, usd, cad], { sort: 'price' }), [cad, usd, unknown])

async function check() {
  const output = process.env.WISHLIST_SAMPLE_DIR
  if (output) await mkdir(output, { recursive: true })
  const filename = 'fixture-' + randomUUID() + '.jpg'
  const file = path.join('public', 'uploads', filename)
  const photo = {
    filename,
    path: '/uploads/' + filename,
    source: 'Sample artwork',
    moderationStatus: 'APPROVED',
  }
  const names = [
    'Hoya australis',
    'Goeppertia orbifolia',
    'Peperomia quadrangularis',
    'Epipremnum aureum ‘N’Joy’',
    'Anthurium × andraeanum ‘Alaska’',
    'Alocasia ‘A particularly long cultivar name which should neatly wrap across the page’',
  ]
  const rows: ShoppingItem[] = Array.from({ length: 150 }, (_, i) => ({
    name: names[i % names.length],
    status: i % 4 === 3 ? 'FULFILLED' : 'WISHLIST',
    priority: 5 - (i % 5),
    desiredSize: '4" pot',
    environment: i % 3 ? 'Bright indirect light · 18–26 °C' : '',
    preferredSellers: i % 2 ? 'Sample Nursery' : '',
    publicSummary: i === 1 ? 'Long note. '.repeat(500) : '',
    catSafety: i % 3 ? 'Requires verification' : '',
    observedRange: i % 3 === 1 ? '15–20 CAD' : '',
    maximumPrice: i % 3 === 1 ? '0' : i % 3 === 2 ? '' : '35',
    idealPrice: i % 3 ? '' : '25',
    photo: i % 3 === 0 ? photo : i % 3 === 1 ? { ...photo, moderationStatus: 'CENSORED' } : null,
  }))
  await writeFile(
    file,
    await sharp('public/axildb-logo.png').flatten({ background: '#eef2e8' }).jpeg().toBuffer(),
    { flag: 'wx' }
  )
  try {
    for (const [count, checklist] of [
      [1, false],
      [3, true],
      [12, false],
      [12, true],
      [150, true],
    ] as const) {
      const pdf = await wishlistPdf(
        'Sample Collection',
        count === 3 ? 'Selected plants' : 'All results',
        rows.slice(0, count),
        checklist
      )
      assert.equal(pdf.subarray(0, 4).toString(), '%PDF')
      assert(pdf.includes('/Subtype /Image'))
      if (output)
        await writeFile(path.join(output, (checklist ? 'checklist' : 'catalog') + '-' + count + '.pdf'), pdf)
    }
    const noPhoto = await wishlistPdf('Sample Collection', 'Filtered results', rows.slice(1, 3))
    assert(!noPhoto.includes('/Subtype /Image'))
    await assert.rejects(
      wishlistPdf('Sample Collection', 'All', Array(wishlistPdfLimit + 1).fill(rows[0])),
      RangeError
    )
  } finally {
    await unlink(file)
  }
}
check().then(() =>
  console.log('Wishlist privacy, filtering, currency separation, PDF modes, media and limits passed.')
)
