"use client"

import { Edit, Save, X } from "lucide-react"

interface CollectionEditToolbarProps {
  editing: boolean
  saving: boolean
  onEdit: () => void
  onCancel: () => void
  onSave: () => void
  saveLabel?: string
  editLabel?: string
  cancelLabel?: string
}

export function CollectionEditToolbar({
  editing,
  saving,
  onEdit,
  onCancel,
  onSave,
  saveLabel = "Tallenna muutokset",
  editLabel = "Muokkaa",
  cancelLabel = "Peruuta",
}: CollectionEditToolbarProps) {
  return (
    <div className="flex items-center justify-end gap-2">
      {editing ? (
        <>
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="inline-flex h-9 items-center gap-2 rounded-md border border-border px-3 text-sm text-muted-foreground transition-colors hover:bg-muted/50 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
            <span>{cancelLabel}</span>
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={saving}
            className="inline-flex h-9 items-center gap-2 rounded-md bg-accent-gold px-3 text-sm font-medium text-background transition-colors hover:bg-accent-gold/90 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? "Tallennetaan…" : saveLabel}</span>
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={onEdit}
          className="inline-flex h-9 items-center gap-2 rounded-md border border-border px-3 text-sm text-foreground transition-colors hover:bg-muted/50"
        >
          <Edit className="h-4 w-4" />
          <span>{editLabel}</span>
        </button>
      )}
    </div>
  )
}
