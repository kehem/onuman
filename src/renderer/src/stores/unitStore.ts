// stores/unitStore.ts
import { defineStore } from 'pinia'

export const useUnitStore = defineStore('unitStore', {
  state: () => ({
    targetUnit: 'mm'
  }),
  actions: {
    setTargetUnit(unit: string) {
      this.targetUnit = unit
    },
    convertUnit(fromUnit: string, value: number, dimension: number = 1): number {
      // Exact factors (1 mm expressed in the unit) so a value converted to another
      // unit and back lands on the number that was entered instead of drifting.
      const conversionRates: Record<string, number> = {
        mm: 1,
        cm: 0.1,
        m: 0.001,
        in: 1 / 25.4,
        ft: 1 / 304.8,
        yd: 1 / 914.4
      }

      const fromRate = conversionRates[fromUnit]
      const toRate = conversionRates[this.targetUnit]
      if (!fromRate || !toRate) return value

      const fromRatePowered = Math.pow(fromRate, dimension)
      const toRatePowered = Math.pow(toRate, dimension)

      return (value / fromRatePowered) * toRatePowered
    }
  },
  persist: true
})
