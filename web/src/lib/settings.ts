import { useSyncExternalStore } from 'react'

export type Settings = {
  compact: boolean
  reduceMotion: boolean
  /** The path that `/` opens. */
  startPage: string
  /** As `Date.getDay()` counts: 0 is Sunday. */
  weekStart: number
  dateFormat: 'mdy' | 'dmy' | 'iso'
}

const KEY = 'settings'
const DEFAULTS: Settings = {
  compact: false,
  reduceMotion: false,
  startPage: '/dashboard',
  weekStart: 1,
  dateFormat: 'mdy',
}

function read(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return DEFAULTS // unreadable, or the browser blocks storage
  }
}

let settings = read()
const listeners = new Set<() => void>()
const system = window.matchMedia('(prefers-reduced-motion: reduce)')

/** The system asks every page for less motion. */
export const systemReducesMotion = () => system.matches

/** Whether to skip animations. The CSS ones stop in index.css. */
export const reducedMotion = () => settings.reduceMotion || system.matches

/** Puts what CSS needs to know on `<html>`: the `compact:` variant and reduced motion. */
function apply() {
  document.documentElement.toggleAttribute('data-compact', settings.compact)
  document.documentElement.toggleAttribute('data-reduce-motion', reducedMotion())
  listeners.forEach((l) => l())
}
apply()
system.addEventListener('change', apply)
// Changed in another tab.
window.addEventListener('storage', () => {
  settings = read()
  apply()
})

export const getSettings = () => settings

export function changeSettings(change: Partial<Settings>) {
  settings = { ...settings, ...change }
  apply()
  localStorage.setItem(KEY, JSON.stringify(settings))
}

/** `App` uses this, so a change draws the whole page again, dates included. */
export function useSettings(): Settings {
  return useSyncExternalStore((l) => {
    listeners.add(l)
    return () => listeners.delete(l)
  }, getSettings)
}
