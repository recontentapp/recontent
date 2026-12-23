import { createPatternHelpers } from 'recontent'

import type * as DS from '../src/components'

export const { definePattern, definePatterns } = createPatternHelpers<typeof DS>()
