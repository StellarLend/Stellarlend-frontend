export interface SecurityHeader {
  readonly key: string;
  readonly value: string;
}

export const SECURITY_HEADERS: readonly SecurityHeader[];
