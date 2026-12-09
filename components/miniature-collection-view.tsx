"use client"

import { useMemo, useState } from "react"
import Image from "next/image"
import Link from "next/link"
import { Layers } from "lucide-react"
import { Search, ArrowLeft } from "lucide-react"
import { ArchiveCard, archiveField } from "@/components/archive-frame"
import type { CollectionCardItem, CollectionEntry } from "@/lib/types/collection"
import { useTranslations } from "@/lib/i18n"

type MiniatureItem = Extract<CollectionCardItem, { card: { kind: "miniature" } }>

const PAINT_STATUS_KEYS: Record<string, string> = {
  unpainted: "unpainted", primed: "primed", in_progress: "in_progress", wip: "in_progress",
  painted: "painted", battle_ready: "painted", based: "based", parade_ready: "based",
}

type MiniatureSystemGroup = {
  id: string
  name: string
  items: MiniatureItem[]
  logo: string | null
}

function getSystemIdentity(entry: CollectionEntry, item: MiniatureItem) {
  const code = typeof entry.metadata.system === "string" ? entry.metadata.system.trim() : ""
  const systemName = typeof entry.metadata.system_name === "string" ? entry.metadata.system_name.trim() : ""
  const gameName = item.card.gameName?.trim() ?? ""
  return {
    id: code || systemName || gameName || "other",
    name: systemName || gameName || code || "Other miniatures",
    logo: code ? `/images/miniature-logos/${code}.svg` : null,
  }
}

function SystemLogo({ name, src }: { name: string; src: string | null }) {
  const [failed, setFailed] = useState(!src)
  return (
    <div className="flex h-24 items-center justify-center p-3">
      {src && !failed ? (
        <Image src={src} alt={name} width={240} height={90} className="max-h-16 w-full object-contain" onError={() => setFailed(true)} />
      ) : (
        <span className="text-center font-heading text-lg font-semibold text-foreground">{name}</span>
      )}
    </div>
  )
}

export function MiniatureCollectionView({ cards }: { cards: CollectionCardItem[] }) {
  const t = useTranslations()
  const [selectedSystem, setSelectedSystem] = useState<string | null>(null)
  const [query, setQuery] = useState("")

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    setSelectedSystem(params.get("miniatureSystem"))
  }, [])

  const selectSystem = (systemId: string | null) => {
    setSelectedSystem(systemId)
    setQuery("")
    const url = new URL(window.location.href)
    if (systemId) url.searchParams.set("miniatureSystem", systemId)
    else url.searchParams.delete("miniatureSystem")
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`)
  }

  const miniatureItems = useMemo(
    () => cards.filter((item): item is MiniatureItem => item.card.kind === "miniature" && item.entry.domain === "miniature" && item.entry.status === "owned"),
    [cards],
  )

  const systems = useMemo(() => {
    const groups = new Map<string, MiniatureSystemGroup>()
    for (const item of miniatureItems) {
      const identity = getSystemIdentity(item.entry, item)
      const group = groups.get(identity.id) ?? { ...identity, items: [] }
      group.items.push(item)
      groups.set(identity.id, group)
    }
    return Array.from(groups.values()).sort((a, b) => a.name.localeCompare(b.name))
  }, [miniatureItems])

  const selected = systems.find((system) => system.id === selectedSystem) ?? null
  const visibleItems = useMemo(() => {
    if (!selected) return []
    const normalized = query.trim().toLocaleLowerCase()
    return [...selected.items]
      .filter(({ card }) => !normalized || [card.title, card.faction, card.armyName, card.unitType, card.paintStatus].filter(Boolean).join(" ").toLocaleLowerCase().includes(normalized))
      .sort((a, b) => a.card.title.localeCompare(b.card.title))
  }, [selected, query])

  if (!selected) {
    return (
      <section className="space-y-5">
        <div>
          <h2 className="font-heading text-2xl font-semibold">{t("collection.miniatureView.title")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("collection.miniatureView.chooseSystem")}</p>
        </div>
        {systems.length === 0 ? (
          <ArchiveCard><div className="p-8 text-center text-muted-foreground">{t("collection.miniatureView.empty")}</div></ArchiveCard>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {systems.map((system) => (
              <ArchiveCard key={system.id} className="h-full transition-transform hover:scale-[1.02]">
                <button type="button" onClick={() => selectSystem(system.id)} className="group flex h-full w-full flex-col p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-gold">
                  <SystemLogo name={system.name} src={system.logo} />
                  <div className="mt-3 flex w-full items-center justify-between gap-2">
                    <span className="min-w-0 text-sm font-medium">{system.name}</span>
                    <span className="shrink-0 rounded-full bg-[var(--archive-gold,#d9b65c)]/15 px-2 py-1 text-xs text-[var(--archive-gold,#d9b65c)]">{system.items.length}</span>
                  </div>
                </button>
              </ArchiveCard>
            ))}
          </div>
        )}
      </section>
    )
  }

  const modelTotal = selected.items.reduce((sum, item) => sum + (item.card.modelCount ?? 0), 0)

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={() => selectSystem(null)} className="inline-flex items-center gap-2 text-sm text-accent-gold hover:underline">
          <ArrowLeft className="h-4 w-4" /> {t("collection.miniatureView.allSystems")}
        </button>
        <span className="text-sm text-muted-foreground">{t("collection.miniatureView.unitCount", { count: visibleItems.length })}</span>
      </div>
      <ArchiveCard>
        <div className="flex items-center gap-3 p-3">
          <div className="w-36 shrink-0"><SystemLogo name={selected.name} src={selected.logo} /></div>
          <div className="min-w-0">
            <h2 className="font-heading text-xl font-semibold">{selected.name}</h2>
            <p className="text-sm text-muted-foreground">{t("collection.miniatureView.collectionSummary", { units: selected.items.length, models: modelTotal })}</p>
          </div>
        </div>
      </ArchiveCard>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("collection.miniatureView.search")} className={`h-10 w-full rounded-md px-3 pl-9 text-sm outline-none ${archiveField}`} />
      </div>
      {visibleItems.length === 0 ? (
        <div className="py-10 text-center text-muted-foreground">{t("collection.miniatureView.noResults")}</div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          {visibleItems.map((item) => {
            const detailTarget = item.entry.detailTarget || "/collection/miniatures/" + encodeURIComponent(item.entry.ownershipId)
            return (
              <ArchiveCard key={item.entry.ownershipId} className="min-w-0 overflow-hidden">
                <Link href={detailTarget} className="group block min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-gold">
                  <div className="relative aspect-[4/3] overflow-hidden bg-black/20">
                    <Image
                      src={item.card.image && item.card.image !== "/placeholder.svg" ? item.card.image : "/images/fallbacks/miniatures-fallback.png"}
                      alt={item.card.title}
                      fill
                      sizes="(max-width: 640px) 48vw, 320px"
                      className="object-contain transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  </div>
                  <div className="space-y-2 p-3">
                    <h3 className="line-clamp-2 min-h-10 text-sm font-semibold leading-5 sm:text-base">{item.card.title}</h3>
                    {(item.card.faction || item.card.unitType) && (
                      <p className="line-clamp-1 text-xs text-muted-foreground">{[item.card.faction, item.card.unitType].filter(Boolean).join(" · ")}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      {item.card.modelCount != null && <span className="inline-flex items-center gap-1"><Layers className="h-3.5 w-3.5" />{item.card.modelCount} {t("collection.miniatureView.models")}</span>}
                      {item.card.pointsTotal != null && <span>{item.card.pointsTotal} pts</span>}
                      {item.card.paintStatus && <span className="truncate">{t(`collection.miniatureView.paintStatuses.${PAINT_STATUS_KEYS[item.card.paintStatus] ?? item.card.paintStatus}`)}</span>}
                    </div>
                  </div>
                </Link>
              </ArchiveCard>
            )
          })}
        </div>
      )}
    </section>
  )
}
