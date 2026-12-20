import { z } from 'zod'
export const frequency = z.enum(['OFF', 'DAILY', 'WEEKLY', 'MONTHLY', 'EVENT'])
export const pause = z.enum(['OFF', 'ACCESS', 'LIMIT', 'UNKNOWN'])
