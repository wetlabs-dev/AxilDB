import { BotanicalName } from '@/components/BotanicalName'
import { formatDate } from '@/lib/time'
import { formatTypography } from '@/lib/typography'
import { assertCollectionTwoFactorReady } from '@/lib/collections'
import { requireUser } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { openUpload } from '@/lib/integrations/upload-request'
import { PHOTO_ACCEPT, photoUploadErrors } from '@/lib/photo-upload'
import { notFound } from 'next/navigation'

export default async function Upload({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ uploadError?: string }>
}) {
  const user = await requireUser()
  await assertCollectionTwoFactorReady(user, 'GARDENER')
  const { id } = await params
  const request = await prisma.$transaction((tx) => openUpload(tx, user, id)).catch(() => null)
  if (!request) notFound()
  const { selection, collection } = request
  const preferences = selection.entityType === 'BLOOM_EVENT'
    ? await prisma.emailPreference.findUnique({ where: { userId: user.id }, select: { timezone: true } })
    : null
  const { uploadError } = await searchParams
  return (
    <main className="mx-auto max-w-xl space-y-4 p-5">
      <h1 className="text-3xl font-bold">Add a photo</h1>
      <p className="break-words">
        {formatTypography(collection.name)} · {selection.entityType === 'PLANT_DEFINITION' ? (
          <>Plant definition · <BotanicalName value={selection.definition} includeAuthority /> · <code>{selection.entityId}</code></>
        ) : (
          <>Accession <code>{selection.plant.plantId}</code>
            {selection.entityType === 'BLOOM_EVENT' && (
              <> · Bloom started {formatDate(selection.bloom.bloomStartDate, preferences?.timezone)} · <code>{selection.entityId}</code></>
            )}
          </>
        )}
      </p>
      {selection.entityType === 'PLANT_DEFINITION' && (
        <p>Uploading here leaves the selected type image unchanged.</p>
      )}
      <p>
        Check the destination before uploading. This link accepts one photo within 15 minutes of the
        request. With permission, the integration can check its status for seven days and receive the
        photo ID after moderation approval.
      </p>
      {uploadError && (
        <p role="alert">
          {Object.hasOwn(photoUploadErrors, uploadError)
            ? photoUploadErrors[uploadError]
            : 'Choose another photo and try again.'}
        </p>
      )}
      <form
        action="/api/photos"
        method="post"
        encType="multipart/form-data"
        className="space-y-4 rounded-xl border p-5"
      >
        <input type="hidden" name="integrationRequestId" value={id} />
        <input type="hidden" name="collectionSlug" value={collection.slug} />
        <input type="hidden" name="entityType" value={selection.entityType} />
        <input type="hidden" name="entityId" value={selection.entityId} />
        <input type="hidden" name="back" value={'/account/integrations/upload/' + id} />
        <label className="block">
          Photo up to 25 MB
          <input
            type="file"
            name="photo"
            className="block max-w-full"
            required
            accept={PHOTO_ACCEPT}
          />
        </label>
        <label className="block">
          Caption (optional)
          <textarea name="caption" className="block w-full rounded border p-2" maxLength={4000} />
        </label>
        <button
          type="submit"
          className="rounded-lg bg-emerald-800 px-4 py-3 font-semibold text-white"
        >
          Upload photo
        </button>
      </form>
    </main>
  )
}
