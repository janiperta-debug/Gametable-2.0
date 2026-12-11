export type MiniUnitCostType = "points" | "team_value" | "threat" | "credits" | "custom"

export interface MiniUnitCostOption {
  id: string
  unitId: string
  edition: string
  costType: MiniUnitCostType
  costValue: number
  costUnit: string
  optionKey: string
  modelCountMin: number | null
  modelCountMax: number | null
  selectionRules: Record<string, unknown>
  sourceName: string
  sourceUrl: string
  sourceVersion: string
  sourceUpdatedAt: string | null
  isCurrent: boolean
}

export interface MiniUnitCostOptionInput extends Omit<MiniUnitCostOption, "id" | "isCurrent"> {
  isCurrent?: boolean
}
