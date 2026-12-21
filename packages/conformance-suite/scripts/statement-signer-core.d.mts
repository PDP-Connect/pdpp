// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

export interface SignerProfile {
  readonly suiteDir?: string;
  readonly partyId?: string;
  readonly partyDisplayName?: string;
  readonly slotsDir?: string;
  readonly declarationsDir?: string;
  readonly artifactLabels?: readonly string[];
  readonly configLabel?: string;
  readonly componentLabels?: Readonly<Record<string, string>>;
  readonly voidDeclarationReason?: string;
  readonly pinsProductPath?: string;
  readonly expandRunDirectory?: (dir: string) => readonly string[];
  readonly joinedReportPath?: (runDirs: readonly string[]) => string | undefined;
  readonly slotReaders?: readonly ((report: unknown) => { slots: readonly unknown[]; refused: readonly unknown[] })[];
}
export interface SignerIO {
  readonly env?: NodeJS.ProcessEnv;
  readonly stdin?: NodeJS.ReadableStream;
  readonly stdout?: NodeJS.WritableStream;
  readonly stderr?: NodeJS.WritableStream;
}
export function main(argv: string[], profile?: SignerProfile, io?: SignerIO): Promise<number>;
export function runCli(entry: (argv: string[]) => Promise<number>): Promise<never>;
