import Dexie, { type Table } from 'dexie'
import type { ExchangeDoc } from './types'

/** One row per exchange: the whole document, replaced atomically on every write. */
export interface DocRow {
  id: string
  updatedAt: string
  doc: ExchangeDoc
}

/** Command IDs already applied, so a double tap or a retry is a no-op. */
export interface CommandRow {
  id: string
  docId: string
  at: string
}

export class KasautiDB extends Dexie {
  docs!: Table<DocRow, string>
  commands!: Table<CommandRow, string>

  constructor(name = 'kasauti') {
    super(name)
    // Add a new .version(n) block for any future change; never edit this one.
    this.version(1).stores({
      docs: 'id, updatedAt',
      commands: 'id, docId',
    })
  }
}
