/** A map of heights: metres per cell, its south-east corner, and how many points it has. Every country the game shows has one. */
export interface Grid { readonly cell: number; readonly x0: number; readonly z0: number; readonly nx: number; readonly nz: number }
