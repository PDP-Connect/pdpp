// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Every duty in locked Core, one record per duty sentence, in Core order.

import type { RequirementRecord } from "../catalog.ts";
import { SEC3TO4_RECORDS } from "./sec3to4.ts";
import { SEC5TO6_RECORDS } from "./sec5to6.ts";
import { SEC7_RECORDS } from "./sec7.ts";
import { SEC8_RECORDS } from "./sec8.ts";
import { SEC9TO13_RECORDS } from "./sec9to13.ts";

export const CORE_RECORDS: readonly RequirementRecord[] = [
  ...SEC3TO4_RECORDS,
  ...SEC5TO6_RECORDS,
  ...SEC7_RECORDS,
  ...SEC8_RECORDS,
  ...SEC9TO13_RECORDS,
];
