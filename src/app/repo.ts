import { ExchangeRepo } from '../store'

/** The one store instance the whole app shares. */
export const repo = new ExchangeRepo()
