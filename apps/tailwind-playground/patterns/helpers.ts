import { createPatternHelpers } from 'recontent'

import type * as DS from '../src/ui'

export const { definePattern, definePatterns } = createPatternHelpers<typeof DS>()
