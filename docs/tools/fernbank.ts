import type { PrismaClient } from '@prisma/client'
import { createHash } from 'node:crypto'
import { dismissalSection, latest } from '../../lib/change-log'
import { plate } from './plates'

const species = [
  ['Hoya carnosa', 'Wax plant', 'A climbing mother plant trained around an oak hoop.'],
  ['Phalaenopsis amabilis', 'Moon orchid', 'White flowers on a long arching spike.'],
  ['Peperomia caperata', 'Ripple peperomia', 'A compact rosette with deep folds between the veins.'],
  ['Anthurium crystallinum', 'Crystal anthurium', 'Velvet leaves with a pale network of veins.'],
  ['Pilea peperomioides', 'Chinese money plant', 'Round leaves on long petioles above basal offsets.'],
  ['Philodendron hederaceum', 'Heartleaf philodendron', 'Trailing stems with copper new growth.'],
  ['Alocasia reginula', 'Black velvet', 'A low crown of dark leaves with prominent veins.'],
  ['Maranta leuconeura', 'Prayer plant', 'Paired markings along the midrib.'],
  ['Asplenium nidus', 'Bird’s nest fern', 'Seeking a young rosette with an intact crown.'],
  ['Hoya linearis', 'Linear hoya', 'Seeking a rooted hanging plant.'],
  ['Begonia maculata', 'Spotted begonia', 'Looking for an established cane with several nodes.'],
  ['Peperomia prostrata', 'String of turtles', 'Looking for a small trailing specimen.'],
] as const

export const exampleTime = Date.UTC(2026, 4, 14, 16)
export async function fernbank(db: PrismaClient, userId: string, collectionId: string) {
  const now = new Date(exampleTime)
  const days = (n: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - n, 12))
  const images = new Map<string, string>()
  await db.userSortPreference.create({
    data: { userId, section: dismissalSection(latest.id), sortKey: 'dismissed' },
  })
  const second = await db.collection.create({
    data: {
      name: 'North Window Nursery',
      description: 'Rooted cuttings for the spring exchange.',
      slug: 'nursery',
      aiFeaturesEnabled: false,
      memberships: { create: { userId, role: 'MANAGER', status: 'ACTIVE' } },
    },
  })
  await db.collectionTransferConnection.create({
    data: {
      sourceCollectionId: collectionId,
      targetCollectionId: second.id,
      requestedById: userId,
      status: 'PENDING',
      requestNote: 'Share rooted cuttings from the spring exchange.',
    },
  })
  for (const [i, name] of ['manager', 'reader', 'sitter'].entries()) {
    const member = await db.user.create({ data: { email: name + '@example.test', passwordHash: 'disabled' } })
    await db.collectionMembership.create({
      data: { userId: member.id, collectionId, role: i === 0 ? 'MANAGER' : 'VIEWER', status: 'ACTIVE' },
    })
  }
  const type = await db.locationType.create({ data: { collectionId, name: 'Room', abbreviation: 'RM' } })
  const zone = await db.locationType.create({
    data: { collectionId, name: 'Growing area', abbreviation: 'GA' },
  })
  const room = await db.location.create({
    data: { collectionId, locationTypeId: type.id, name: 'Conservatory', code: 'FC' },
  })
  const places = []
  for (const [i, name] of ['Warm cabinet', 'East window', 'Propagation bench', 'Quarantine room'].entries()) {
    const place = await db.location.create({
      data: {
        collectionId,
        locationTypeId: i === 3 ? type.id : zone.id,
        parentLocationId: i === 3 ? null : room.id,
        name,
        code: ['WC', 'EW', 'PB', 'QR'][i],
        sortOrder: i,
      },
    })
    places.push(place.id)
    await db.locationEnvironmentProfile.create({
      data: {
        collectionId,
        locationId: place.id,
        temperatureMinC: 19,
        temperatureMaxC: 25,
        humidityMinPercent: i === 0 ? 70 : 50,
        humidityMaxPercent: i === 0 ? 80 : 65,
        lightMinLux: 3500,
        lightMaxLux: 9200,
        photoperiodHours: 12,
        measuredAt: days(2),
      },
    })
  }
  const recipe = await db.fertilizerRecipe.create({
    data: {
      collectionId,
      name: 'Conservatory foliage blend',
      description: 'Two-part sample for the east window collection.',
      waterVolume: '2',
      waterVolumeUnit: 'L',
      strengthLabel: 'Light feed',
      frequencyDays: 28,
      draft: false,
    },
  })
  for (const [i, name] of ['Fernbank Leaf A', 'Fernbank Trace B'].entries()) {
    const product = await db.fertilizerProduct.create({
      data: { collectionId, name, brand: 'Fernbank', notes: 'Fictional product for the manual.' },
    })
    await db.fertilizerRecipeProduct.create({
      data: { recipeId: recipe.id, productId: product.id, amount: i ? '1' : '2', unit: 'mL', sortOrder: i },
    })
  }
  const mix = await db.substrateRecipe.create({
    data: {
      collectionId,
      name: 'Cabinet bark mix',
      slug: 'cabinet-bark',
      description: 'An open mix for the climbing collection.',
    },
  })
  const v = await db.substrateRecipeVersion.create({
    data: {
      collectionId,
      substrateRecipeId: mix.id,
      versionNumber: 1,
      status: 'ACTIVE',
      totalPercent: 100,
      createdAt: days(180),
    },
  })
  for (const [i, name] of ['Orchid bark', 'Coconut coir', 'Pumice'].entries()) {
    const part = await db.substrateComponent.create({
      data: { collectionId, name, slug: 'sample-' + i, displayColor: ['#995637', '#bf935f', '#839886'][i] },
    })
    await db.substrateRecipeComponent.create({
      data: {
        collectionId,
        substrateRecipeVersionId: v.id,
        substrateComponentId: part.id,
        percentByVolume: [50, 30, 20][i],
        sortOrder: i,
      },
    })
  }
  await db.substrateRecipe.update({ where: { id: mix.id }, data: { activeVersionId: v.id } })
  const register = await db.taxonomicAuthority.create({
    data: {
      collectionId,
      name: 'Fernbank Plant Register',
      abbreviation: 'FPR',
      description: 'Fictional local name register.',
    },
  })
  const definitions = []
  for (const [i, [taxon, label, description]] of species.entries()) {
    const [genus, speciesName] = taxon.split(' ')
    const d = await db.plantDefinition.create({
      data: {
        id: 'fern-definition-' + i,
        collectionId,
        genus,
        taxonomicAuthorityId: register.id,
        taxonomicAuthoritySource: 'MANUAL',
        confidence: 'PROBABLE',
        aliases: {
          create: {
            collectionId,
            name: label,
            aliasType: 'COMMON_NAME',
            source: 'Fernbank collection label',
            confidence: 'PROBABLE',
          },
        },
        species: speciesName,
        description,
        notes: label,
        createdAt: days(330 - i),
        ...(i >= 8
          ? {
              acquisitionStatus: 'WISHLIST',
              acquisitionPriority: i === 8 ? 5 : 4,
              idealPurchasePrice: 25,
              maximumPurchasePrice: 32,
              desiredSpecimenSize: '10 cm pot',
              acquisitionInterestNotes: description,
            }
          : {}),
      },
    })
    definitions.push(d)
    if (i >= 8) {
      const url = 'https://nursery.example.test/plants/' + i
      const listing = await db.watchListing.create({
        data: {
          collectionId,
          plantDefinitionId: d.id,
          identity: 'sample-' + i,
          url,
          variant: '10 cm pot',
          checkedAt: days(1),
          verifiedAt: days(1),
        },
      })
      for (const age of [12, 1]) {
        const obs = await db.plantObservation.create({
          data: {
            collectionId,
            plantDefinitionId: d.id,
            createdByUserId: userId,
            listingId: listing.id,
            listingUrl: url,
            vendor: i % 2 ? 'North Window Nursery' : 'Orchard Glass',
            observedAt: days(age),
            observedPrice: age === 1 ? 18 + i - 8 : 26,
            currency: 'USD',
            specimenSize: '10 cm pot',
            availability: age === 12 || i === 11 ? 'SOLD_OUT' : 'LIMITED',
            notes: 'Sample listing · $6 shipping',
          },
        })
        if (age === 1)
          await db.watchListing.update({ where: { id: listing.id }, data: { currentId: obs.id } })
      }
      continue
    }
    await db.plantDefinitionCareCadence.create({
      data: {
        plantDefinitionId: d.id,
        activity: 'WATERING',
        interval: 7,
        unit: 'DAY',
        activatedAt: days(120),
      },
    })
    await db.plantHusbandryGuide.create({
      data: {
        collectionId,
        plantDefinitionId: d.id,
        summaryLight: 'Filtered morning light',
        summaryWater: 'Check the medium before watering.',
        summaryCare: description,
        wateringCycleNotes: 'Record the pot weight before each round.',
        lightDuration: '12 hours on the conservatory timer',
        mediumPreferred: i === 1 ? 'Coarse orchid bark' : 'Cabinet bark mix',
        mediumDrainage: 'Free draining with an open base',
        environmentPhotoperiodMinHours: 11,
        environmentPhotoperiodMaxHours: 13,
        environmentAvoidDrafts: true,
        fertilizationSeasonalSchedule: 'Review growth at the start of each season.',
        ...(i === 0 ? { fertilizerRecipeId: recipe.id, fertilizationCadenceDays: 28 } : {}),
      },
    })
  }
  const accessions = []
  for (let i = 0; i < 18; i++) {
    const index = i % 8,
      cutting = i >= 8
    const date = days(cutting ? 90 - i : i === 7 ? 105 : 310 - i)
    const plant = await db.plantInstance.create({
      data: {
        id: 'fern-instance-' + i,
        collectionId,
        plantDefinitionId: definitions[index].id,
        plantId: 'FC-' + String(i + 1).padStart(3, '0'),
        instanceType: cutting ? 'PROPAGATION' : 'MOTHER',
        createdAt: date,
        currentLocationId: places[i === 7 ? 3 : cutting ? 2 : [0, 3, 6].includes(i) ? 0 : 1],
        ...(cutting
          ? { propagationDate: date, propagationEstablishedAt: days(30) }
          : { acquisitionDate: date, source: 'North Window Nursery', purchasePrice: 14 + i * 2 }),
        ...(i === 5
          ? { isSportCandidate: true, sportDescription: 'A cream sector appeared on the last two leaves.' }
          : {}),
      },
    })
    accessions.push(plant.id)
    const plantInstanceId = plant.id
    if (cutting) {
      const event = await db.propagationEvent.create({
        data: {
          collectionId,
          successStatus: 'SUCCESS',
          createdAt: date,
          method: [
            'STEM_CUTTING',
            'KEIKI',
            'LEAF_CUTTING',
            'DIVISION',
            'OFFSET',
            'STEM_CUTTING',
            'DIVISION',
            'DIVISION',
          ][index],
          date,
          notes: 'Established on the propagation bench.',
        },
      })
      await db.parentageLink.create({
        data: {
          propagationEventId: event.id,
          parentPlantInstanceId: accessions[index],
          parentRole: 'MOTHER',
        },
      })
      await db.propagationChild.create({
        data: { propagationEventId: event.id, childPlantInstanceId: plant.id },
      })
    }
    for (const age of [10, 3])
      await db.plantCareEvent.create({
        data: {
          plantInstanceId,
          userId,
          collectionId,
          eventType: 'WATERED',
          performedAt: days(age + (i % 6)),
          notes: 'Checked roots and drained the saucer.',
        },
      })
    if (!cutting) {
      await db.plantAcquisitionRecord.create({
        data: {
          collectionId,
          plantDefinitionId: definitions[index].id,
          createdByUserId: userId,
          acquiredAt: date,
          createdAt: date,
          price: 14 + i * 2,
          quantity: 1,
          currency: 'USD',
          vendor: 'North Window Nursery',
          specimenSize: 'Rooted plant',
          potSize: '10 cm',
          initialLocationId: plant.currentLocationId,
          fulfillmentChoice: 'FULFILLED',
          plantInstances: { create: { plantInstanceId, createdAt: date } },
        },
      })
      const filename = 'fern-plate-' + i + '.jpg',
        path = '/uploads/' + filename
      const art = plate(i)
      images.set(path, art)
      await db.photo.create({
        data: {
          collectionId,
          uploadedByUserId: userId,
          entityType: 'PLANT_INSTANCE',
          entityId: plant.id,
          filename,
          path,
          caption: species[index][1] + ' · Illustration',
          isCover: true,
          moderationStatus: 'APPROVED',
          createdAt: days(i + 1),
          source: 'Fernbank original illustration',
        },
      })
    }
  }
  const plantInstanceId = accessions[0]
  await db.plantInstanceSubstrate.create({
    data: {
      collectionId,
      plantInstanceId,
      substrateMode: 'RECIPE',
      substrateRecipeVersionId: v.id,
      startedAt: days(120),
    },
  })
  await db.plantSubstrateHistory.create({
    data: {
      collectionId,
      plantInstanceId,
      newMode: 'RECIPE',
      newRecipeVersionId: v.id,
      reason: 'Moved to a larger hanging pot',
      changedAt: days(120),
      changedByUserId: userId,
    },
  })
  await db.bloomEvent.create({
    data: {
      collectionId,
      plantInstanceId: accessions[1],
      bloomStartDate: days(8),
      peakBloomDate: days(2),
      flowerCount: 6,
      firstBloom: true,
      notes: 'Six ivory flowers on a single arching spike.',
    },
  })
  await db.follow.create({
    data: {
      collectionId,
      userId,
      scope: 'SPECIMEN',
      entityType: 'PLANT_INSTANCE',
      entityId: plantInstanceId,
      label: 'FC-001 · Wax plant',
    },
  })
  await db.reminder.create({
    data: { collectionId, userId, title: 'Check the new roots', dueAt: days(-3), pausedAt: days(1) },
  })
  const sheet = await db.careSheet.create({
    data: {
      collectionId,
      createdById: userId,
      title: 'East window · Weekend rounds',
      sections: ['WATERING', 'NOTES'],
    },
  })
  const exhibit = await db.collectionExhibit.create({
    data: {
      collectionId,
      title: 'Leaves in relief',
      slug: 'leaves-in-relief',
      createdByUserId: userId,
      description: 'A study of texture, from rippled rosettes to velvet leaves.',
    },
  })
  for (const [i, id] of accessions.slice(0, 6).entries()) {
    if ([1, 2, 4, 5].includes(i))
      await db.careSheetPlant.create({
        data: { collectionId, careSheetId: sheet.id, plantInstanceId: id, displayOrder: i },
      })
    await db.collectionExhibitPlant.create({
      data: { exhibitId: exhibit.id, plantInstanceId: id, sortOrder: i },
    })
  }
  const inspection = await db.plantCondition.create({
    data: {
      collectionId,
      userId,
      plantInstanceId: accessions[7],
      category: 'PEST',
      notes: 'Inspect undersides of the newest leaves.',
      observedAt: days(3),
    },
  })
  await db.plantQuarantine.create({
    data: {
      collectionId,
      plantInstanceId: accessions[7],
      quarantineLocationId: places[3],
      createdByUserId: userId,
      reason: 'New arrival inspection',
      startDate: days(14),
      targetReleaseDate: days(-7),
    },
  })
  const treatment = await db.treatmentDefinition.create({
    data: {
      collectionId,
      name: 'Leaf inspection and rinse',
      slug: 'leaf-inspection',
      category: 'OTHER',
      description: 'Check the underside of each leaf and record observations.',
      requiresQuarantine: true,
    },
  })
  const plan = await db.treatmentPlan.create({
    data: {
      collectionId,
      plantInstanceId: accessions[7],
      plantConditionId: inspection.id,
      title: 'Quarantine leaf check',
      status: 'ACTIVE',
      startedAt: days(2),
      targetCompletionAt: days(-5),
      createdByUserId: userId,
    },
  })
  await db.treatmentPlanStep.create({
    data: {
      collectionId,
      treatmentPlanId: plan.id,
      treatmentDefinitionId: treatment.id,
      stepType: 'TREATMENT',
      title: 'Inspect new growth before release',
      scheduledAt: days(-2),
      timingMode: 'FIXED',
      sortOrder: 1,
      required: true,
      status: 'PENDING',
    },
  })
  await db.serverIncident.create({
    data: {
      type: 'MANUAL',
      category: 'NETWORK',
      severity: 'INFO',
      status: 'RESOLVED',
      title: 'Cabinet sensor reconnected',
      detectedAt: days(5),
      resolvedAt: new Date(days(5).getTime() + 1800000),
      durationSeconds: 1800,
      createdByUserId: userId,
    },
  })
  for (const [i, eventType] of ['bloom.started', 'care.watered', 'bloom.peaked'].entries()) {
    const id = accessions[i === 1 ? 0 : 1]
    await db.domainEvent.create({
      data: {
        eventType,
        collectionId,
        aggregateType: 'PlantInstance',
        aggregateId: id,
        actorUserId: userId,
        visibility: 'COLLECTION_MEMBER',
        occurredAt: days([8, 3, 2][i]),
        payloadJson: { plantInstanceId: id },
        summaryJson: { title: ['First flowers opened', 'Wax plant watered', 'Six flowers open'][i] },
        idempotencyKey: 'fern-event-' + i,
        processingStatus: 'PROCESSED',
      },
    })
  }
  const assets = Array.from(images, ([path, svg]) => ({
    path,
    sha256: createHash('sha256').update(svg).digest('hex'),
    synthetic: true,
    credit: 'Original Fernbank artwork',
    usage: 'Manual fixture only',
  }))
  if (new Set(assets.map((a) => a.sha256)).size !== 8) throw Error('Illustration inventory mismatch')
  const counts = await Promise.all([
    db.plantDefinition.count({ where: { collectionId } }),
    db.plantInstance.count({ where: { collectionId } }),
    db.plantAcquisitionRecord.count({ where: { collectionId } }),
    db.watchListing.count({ where: { collectionId, currentId: { not: null } } }),
    db.propagationEvent.count({ where: { collectionId, successStatus: 'SUCCESS' } }),
    db.photo.count({ where: { collectionId, moderationStatus: 'APPROVED' } }),
  ])
  if (counts.join(',') !== '12,18,8,4,10,8') throw Error('Incomplete Fernbank collection')
  return images
}
