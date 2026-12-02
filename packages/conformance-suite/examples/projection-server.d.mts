// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Server } from "node:http";

type ProjectFields = (record: Record<string, string>, fields: string[]) => Record<string, string>;

export const projectApprovedFields: ProjectFields;
export function startProjectionTarget(options: { projectFields: ProjectFields; port?: number }): Promise<Server>;
