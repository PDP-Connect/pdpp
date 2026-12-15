// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import Link from "next/link";
import { Suspense } from "react";
import { isContributorSurfaceEnabled } from "@/lib/contributor-surface.ts";
import { REPORTS_EMAIL, REPORTS_EMAIL_HREF, siteConfig } from "@/lib/site-config.ts";
import { GITHUB_REPO_URL, LFDT_COPYRIGHT_NOTICE, LFPROJECTS_URL, SITE_LICENSES } from "@/lib/site-facts.ts";
import { cn } from "@/lib/utils.ts";
import { ColorSchemeMenu } from "../elements/color-scheme-menu.tsx";
import { DiscordIcon, GithubIcon, WordmarkIcon } from "../elements/icons.tsx";
import { Text } from "../typography/text.tsx";

const GITHUB_URL_SCHEME_RE = /^https?:\/\//u;
const githubDisplayText = GITHUB_REPO_URL.replace(GITHUB_URL_SCHEME_RE, "");

// ONE footer, identical on every page. The owner's finding was that the footer
// differed on all four pages; the fix is a single component that takes no
// per-page props, so there is no seam where they can diverge again.
//
// Column order and content are load-bearing:
//   BRAND       — wordmark + protocol name.
//   LICENSE     — licenses (spec first) + governance.
//   COMMUNITY   — Discord, the mailing list, and the GitHub repository
//                 (SOURCE folded in here).
//
// Three columns on all pages.
//
// Type via Text; column rhythm via flex gap (footer is outside .pdpp-doc —
// no prose p margin to zero).
// License rows stay a dl — leave .pdpp-doc table / .pdpp-impl-table alone.

// w-fit: withIcon is inline-flex in a flex-col and would otherwise stretch.
// Underline lives on the label, not the flex <a> — otherwise the icon's box
// drops border-b below the text content edge the other footer links use.
const footerLinkColorClassName = cn(
  "text-on-primary-emphasis! w-fit no-underline",
  "hover:text-white! focus-visible:text-white!"
);
const footerLinkUnderlineClassName = cn(
  "border-on-primary-emphasis/30 border-b border-solid",
  "hover:border-on-primary-emphasis focus-visible:border-on-primary-emphasis",
  "group-hover:border-on-primary-emphasis group-focus-visible:border-on-primary-emphasis"
);
const footerLinkClassName = cn(footerLinkColorClassName, footerLinkUnderlineClassName);

const colClassName = "flex max-w-[34ch] flex-col gap-1.5";

export function PdppConceptFooter() {
  return (
    <footer
      className={cn(
        "relative",
        "text-on-primary-emphasis-soft mt-24 font-sans text-[13px] leading-[1.7]",
        "border-t border-[color-mix(in_srgb,var(--primary)_55%,transparent)]",
        "bg-primary-emphasis"
      )}
      data-selection-ground="teal-deep"
      data-slot="pdpp-editorial-footer"
    >
      <div
        className={cn(
          // Same measure as masthead / PdppConceptPage
          "max-w-page container",
          // Stack by default; three-col row from 721px (concept surface omits md: theme)
          "flex flex-col gap-6 py-8",
          "min-[721px]:flex-row min-[721px]:flex-wrap min-[721px]:gap-y-8 min-[721px]:pt-10 min-[721px]:pb-24",
          "min-[721px]:max-xl:justify-between min-[721px]:max-xl:gap-x-16",
          "xl:gap-x-0"
        )}
      >
        <div className={cn(colClassName, "xl:max-w-none xl:min-w-0 xl:flex-1")}>
          <Link
            aria-label="PDPP, home"
            className="text-on-primary-emphasis hover:text-white! focus-visible:text-white!"
            href="/"
          >
            <WordmarkIcon />
          </Link>
          <Text color="onAccentLabel" size="stamp" weight="normal">
            personal data portabilty protocol
          </Text>
        </div>

        <div
          className={cn(
            // Mobile: two stacks are siblings, not outer-flex children (`contents`
            // only from 721px–xl). Without this gap they abut.
            "flex flex-col gap-6",
            "min-[721px]:max-xl:contents",
            "xl:flex xl:shrink-0 xl:flex-row xl:gap-x-8"
          )}
        >
          <div className={cn(colClassName, "max-w-[40ch] gap-6 tabular-nums")}>
            <div className="flex flex-col gap-1.5">
              <Text color="onAccentLabel" size="stamp" weight="normal">
                License
              </Text>
              <dl className="m-0 flex flex-col gap-0.5 tabular-nums">
                {SITE_LICENSES.map((row) => (
                  <div className="flex gap-1.5 whitespace-nowrap" key={row.artifact}>
                    <dt className="m-0 opacity-75">{row.artifact}:</dt>
                    <dd className="m-0">
                      <a className={footerLinkClassName} href={row.href} rel="noopener noreferrer" target="_blank">
                        {row.spdx}
                      </a>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="flex flex-col gap-1.5">
              <Text color="onAccentLabel" size="stamp" weight="normal">
                Governance
              </Text>
              {/* Same row gap as the license dl — not Text <p> siblings at gap-1.5. */}
              <div className="flex flex-col gap-0.5">
                <div>
                  PDP-Connect is an{" "}
                  <a
                    className={footerLinkClassName}
                    href="https://www.lfdecentralizedtrust.org/"
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    LF Decentralized Trust
                  </a>{" "}
                  Lab.
                </div>
                {/* Internal routes, so next/link rather than the bare <a> the
                    LFDT attribution above uses (that one leaves the site). */}
                <div>
                  <Link className={footerLinkClassName} href="/specification#governance">
                    Governance, membership and conformance
                  </Link>
                </div>
                <div>
                  <Link className={footerLinkClassName} href="/principles">
                    PDPP Principles
                  </Link>
                </div>
                <div>
                  <Link className={footerLinkClassName} href="/apps">
                    Is your app on PDPP?
                  </Link>
                </div>
                <div>
                  <Link className={footerLinkClassName} href="/conformance">
                    Test your implementation
                  </Link>
                </div>
              </div>
            </div>
          </div>

          <div className={cn(colClassName, "gap-6")}>
            <div className="flex flex-col gap-1.5">
              <Text color="onAccentLabel" size="stamp" weight="normal">
                Community
              </Text>
              <Text
                as="a"
                className={cn("group", footerLinkColorClassName)}
                color="onAccent"
                href={siteConfig.discordUrl}
                rel="noopener noreferrer"
                size="inherit"
                target="_blank"
                withIcon
              >
                <DiscordIcon />
                <span className={footerLinkUnderlineClassName}>#pdp-connect on LFDT Discord</span>
              </Text>
              <Text
                as="a"
                className={cn("group", footerLinkColorClassName)}
                color="onAccent"
                href={siteConfig.mailingListUrl}
                rel="noopener noreferrer"
                size="inherit"
                target="_blank"
              >
                <span className={footerLinkUnderlineClassName}>pdp-connect-discuss mailing list</span>
              </Text>
            </div>
            <div className="flex flex-col gap-1.5">
              <Text color="onAccentLabel" size="stamp" weight="normal">
                Source
              </Text>
              <Text
                as="a"
                className={cn("group", footerLinkColorClassName)}
                color="onAccent"
                href={GITHUB_REPO_URL}
                rel="noopener noreferrer"
                size="inherit"
                target="_blank"
                withIcon
              >
                <GithubIcon />
                <span className={footerLinkUnderlineClassName}>{githubDisplayText}</span>
              </Text>
            </div>
            {/* Two addresses, and they are never the same one. Reports is an
                LF Decentralized Trust mailbox fixed by GOVERNANCE.md's own
                header and is where a conduct or conformance report goes;
                General is the project's own address for everything else.
                Routing a report to the general mailbox, or general mail to
                the reports one, is the failure this separation exists to
                prevent. */}
            <div className="flex flex-col gap-1.5">
              <Text color="onAccentLabel" size="stamp" weight="normal">
                Contact
              </Text>
              <Text color="onAccentSoft" size="inherit">
                Reports:{" "}
                <a className={footerLinkClassName} href={REPORTS_EMAIL_HREF}>
                  {REPORTS_EMAIL}
                </a>
              </Text>
              <Text color="onAccentSoft" size="inherit">
                General:{" "}
                <a className={footerLinkClassName} href={`mailto:${siteConfig.generalContact}`}>
                  {siteConfig.generalContact}
                </a>
              </Text>
            </div>
          </div>
        </div>

        {isContributorSurfaceEnabled() && (
          <div className="self-start min-[721px]:absolute min-[721px]:right-5 min-[721px]:bottom-5">
            <Suspense fallback={<div aria-hidden className="min-h-11 w-40" />}>
              <ColorSchemeMenu />
            </Suspense>
          </div>
        )}
      </div>

      <div className="max-w-page container pb-8">
        <Text className="leading-normal whitespace-normal md:w-1/2" color="onAccentLabel" size="stamp" weight="normal">
          {LFDT_COPYRIGHT_NOTICE}. For web site terms of use, trademark policy and other project policies please see{" "}
          <a
            className={cn(footerLinkClassName, "break-words")}
            href={LFPROJECTS_URL}
            rel="noopener noreferrer"
            target="_blank"
          >
            {LFPROJECTS_URL.replace(GITHUB_URL_SCHEME_RE, "")}
          </a>
          .
        </Text>
      </div>
    </footer>
  );
}
