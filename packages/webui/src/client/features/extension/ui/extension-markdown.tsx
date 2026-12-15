import { Fragment, useState, type ReactNode } from "react";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdownLanguage from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

const LANGUAGES = {
  bash,
  css,
  go,
  java,
  javascript,
  json,
  markdown: markdownLanguage,
  python,
  rust,
  typescript,
  xml,
  yaml,
} as const;

for (const [name, language] of Object.entries(LANGUAGES)) {
  if (!hljs.getLanguage(name)) hljs.registerLanguage(name, language);
}

/** Desktop's extension Link rule: https anywhere, or http on localhost, without credentials. */
export function isSafeExtensionHref(href: string): boolean {
  if (typeof href !== "string" || href.length === 0 || href.length > 2_048) {
    return false;
  }
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.username !== "" || url.password !== "") return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && url.hostname.toLowerCase() === "localhost";
}

function highlight(source: string, language: string | undefined): string | undefined {
  if (!language) return undefined;
  const normalized = language.trim().toLowerCase();
  if (!hljs.getLanguage(normalized)) return undefined;
  try {
    const value = hljs.highlight(source, { language: normalized, ignoreIllegals: true }).value;
    return value.length > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

/** A `Code` block with syntax highlighting and a wrap preference. */
export function ExtensionCodeBlock(props: {
  readonly source: string;
  readonly language?: string;
  readonly wrap?: boolean;
}) {
  const [wrapPreference, setWrapPreference] = useState<boolean | undefined>(undefined);
  const wrap = props.wrap ?? wrapPreference ?? false;
  const highlighted = highlight(props.source, props.language);
  return (
    <div className="webui-extension-code-block" data-wrap={wrap ? "true" : "false"}>
      <div className="webui-extension-code-header">
        {props.language ? (
          <span className="webui-extension-code-language">{props.language}</span>
        ) : (
          <span />
        )}
        {props.wrap === undefined ? (
          <button
            type="button"
            className="webui-extension-code-toggle"
            onClick={() => setWrapPreference(!wrap)}
          >
            {wrap ? "不换行" : "换行"}
          </button>
        ) : null}
      </div>
      <pre className="webui-extension-code">
        {highlighted !== undefined ? (
          <code
            className={`hljs language-${props.language ?? "text"}`}
            dangerouslySetInnerHTML={{ __html: highlighted }}
          />
        ) : (
          <code>{props.source}</code>
        )}
      </pre>
    </div>
  );
}

function inlineNodes(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern =
    /(!\[[^\]]*\]\([^)]*\))|(`[^`]+`)|(\*\*[^*]+\*\*)|(~~[^~]+~~)|(\[[^\]]+\]\([^)]+\))|(\*[^*\n]+\*)/gu;
  let cursor = 0;
  let index = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > cursor) nodes.push(text.slice(cursor, start));
    const token = match[0];
    if (token.startsWith("![")) {
      const alt = /^!\[([^\]]*)\]/u.exec(token)?.[1] ?? "";
      if (alt) nodes.push(<Fragment key={index}>{alt}</Fragment>);
    } else if (token.startsWith("`")) {
      nodes.push(
        <code className="webui-extension-md-code" key={index}>
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**")) {
      nodes.push(<strong key={index}>{inlineNodes(token.slice(2, -2))}</strong>);
    } else if (token.startsWith("~~")) {
      nodes.push(<del key={index}>{inlineNodes(token.slice(2, -2))}</del>);
    } else if (token.startsWith("[")) {
      const link = /^\[([^\]]+)\]\(([^)]+)\)$/u.exec(token);
      if (link) {
        const label = link[1] ?? "";
        const href = (link[2] ?? "").trim();
        nodes.push(
          isSafeExtensionHref(href) ? (
            <a
              key={index}
              className="webui-extension-link"
              href={href}
              target="_blank"
              rel="noreferrer noopener"
            >
              {inlineNodes(label)}
            </a>
          ) : (
            <Fragment key={index}>{inlineNodes(label)}</Fragment>
          ),
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith("*")) {
      nodes.push(<em key={index}>{inlineNodes(token.slice(1, -1))}</em>);
    }
    cursor = start + token.length;
    index += 1;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

/** A bounded Markdown renderer for extension content: no HTML, no images, safe links only. */
export function ExtensionMarkdownBody(props: {
  readonly text: string;
  readonly dim?: boolean;
}) {
  const lines = props.text.replace(/\r\n?/gu, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;
  let key = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (line.trim() === "") {
      index += 1;
      continue;
    }
    const fence = /^\s*```\s*([A-Za-z0-9_+-]*)\s*$/u.exec(line);
    if (fence) {
      const language = fence[1] || undefined;
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```\s*$/u.test(lines[index] ?? "")) {
        body.push(lines[index] ?? "");
        index += 1;
      }
      index += 1;
      blocks.push(
        <ExtensionCodeBlock
          key={key}
          source={body.join("\n")}
          {...(language ? { language } : {})}
        />,
      );
      key += 1;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/u.exec(line);
    if (heading) {
      const level = Math.min(6, Math.max(1, (heading[1] ?? "#").length));
      const content = inlineNodes(heading[2] ?? "");
      blocks.push(
        level <= 2 ? (
          <h3 key={key} className={`webui-extension-md-h${level}`}>
            {content}
          </h3>
        ) : (
          <h4 key={key} className={`webui-extension-md-h${level}`}>
            {content}
          </h4>
        ),
      );
      key += 1;
      index += 1;
      continue;
    }
    if (/^\s*(?:[-*_])(?:\s*[-*_]){2,}\s*$/u.test(line)) {
      blocks.push(<hr key={key} className="webui-extension-md-hr" />);
      key += 1;
      index += 1;
      continue;
    }
    if (/^\s*>\s?/u.test(line)) {
      const quote: string[] = [];
      while (index < lines.length && /^\s*>\s?/u.test(lines[index] ?? "")) {
        quote.push((lines[index] ?? "").replace(/^\s*>\s?/u, ""));
        index += 1;
      }
      blocks.push(
        <blockquote key={key} className="webui-extension-md-quote">
          {inlineNodes(quote.join(" "))}
        </blockquote>,
      );
      key += 1;
      continue;
    }
    if (/^\s*(?:[-*+]|\d+[.)])\s+/u.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/u.test(line);
      const items: string[] = [];
      while (index < lines.length && /^\s*(?:[-*+]|\d+[.)])\s+/u.test(lines[index] ?? "")) {
        items.push((lines[index] ?? "").replace(/^\s*(?:[-*+]|\d+[.)])\s+/u, ""));
        index += 1;
      }
      const list = items.map((item, itemIndex) => (
        <li key={itemIndex}>{inlineNodes(item)}</li>
      ));
      blocks.push(
        ordered ? (
          <ol key={key} className="webui-extension-md-list">
            {list}
          </ol>
        ) : (
          <ul key={key} className="webui-extension-md-list">
            {list}
          </ul>
        ),
      );
      key += 1;
      continue;
    }
    const paragraph: string[] = [];
    while (
      index < lines.length &&
      (lines[index] ?? "").trim() !== "" &&
      !/^\s*(?:```|#{1,6}\s|>|(?:[-*+]|\d+[.)])\s+)/u.test(lines[index] ?? "")
    ) {
      paragraph.push(lines[index] ?? "");
      index += 1;
    }
    blocks.push(
      <p key={key} className="webui-extension-md-p">
        {inlineNodes(paragraph.join(" "))}
      </p>,
    );
    key += 1;
  }
  return (
    <div
      className="webui-extension-markdown"
      data-extension-markdown="true"
      data-dim={props.dim === true ? "true" : undefined}
    >
      {blocks}
    </div>
  );
}
