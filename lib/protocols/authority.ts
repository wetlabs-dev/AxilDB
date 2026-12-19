import { Prisma } from '@prisma/client'

export const authorityHold='Enrollment authority requires review'

// SQL equivalent of enrollmentAuthorized for set-based reads. The outer
// enrollment is e. Later campaign additions carry their own initiator.
// Select only the MFA activation marker, never credentials or recovery codes.
export const authorizedInitiator=Prisma.sql`EXISTS (
  SELECT 1 FROM "ProtocolCampaign" campaign
  JOIN "Collection" collection ON collection.id=campaign."collectionId" AND collection.status='ACTIVE'
  JOIN "CollectionMembership" member ON member."collectionId"=collection.id AND member.status='ACTIVE'
    AND member.role IN ('GARDENER','MANAGER','ADMIN','OWNER')
  JOIN "User" initiator ON initiator.id=member."userId" AND initiator."disabledAt" IS NULL
  JOIN "UserTwoFactor" mfa ON mfa."userId"=initiator.id AND mfa."enabledAt" IS NOT NULL
  WHERE campaign.id=e."campaignId" AND campaign."collectionId"=e."collectionId"
    AND member."userId"=coalesce(e.context->>'initiatedBy',campaign."initiatedBy")
)`
