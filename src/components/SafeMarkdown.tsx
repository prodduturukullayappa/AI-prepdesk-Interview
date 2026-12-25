import React from "react";

interface SafeMarkdownProps {
  content: string;
  className?: string;
}

function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return tokens.map((token, idx) => {
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>
      );
    }
    if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[0.85em]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith("*") && token.endsWith("*") && token.length > 2) {
      return (
        <em key={idx} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}

export function SafeMarkdown({ content, className = "" }: SafeMarkdownProps) {
  const lines = content.split(/\r?\n/);
  const elements: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyPrefix: string) => {
    if (listItems.length > 0) {
      elements.push(
        <ul
          key={`${keyPrefix}-list`}
          className="my-2 ml-4 list-disc space-y-1 text-slate-700"
        >
          {listItems.map((item, i) => (
            <li key={i} className="leading-relaxed">
              {renderInline(item)}
            </li>
          ))}
        </ul>
      );
      listItems = [];
    }
  };

  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`empty-${index}`);
      return;
    }

    if (line.startsWith("### ")) {
      flushList(`h3-${index}`);
      elements.push(
        <h4
          key={index}
          className="mt-3 mb-1 text-sm font-semibold text-slate-900 font-display"
        >
          {renderInline(line.slice(4))}
        </h4>
      );
      return;
    }

    if (line.startsWith("## ") || line.startsWith("# ")) {
      flushList(`h2-${index}`);
      const text = line.startsWith("## ") ? line.slice(3) : line.slice(2);
      elements.push(
        <h3
          key={index}
          className="mt-3 mb-1.5 text-[15px] font-semibold text-slate-900 font-display"
        >
          {renderInline(text)}
        </h3>
      );
      return;
    }

    const bulletMatch = line.match(/^[-*]\s+(.+)/);
    if (bulletMatch) {
      listItems.push(bulletMatch[1]);
      return;
    }

    const numMatch = line.match(/^\d+\.\s+(.+)/);
    if (numMatch) {
      listItems.push(numMatch[1]);
      return;
    }

    flushList(`p-${index}`);
    elements.push(
      <p key={index} className="my-1.5 leading-relaxed text-slate-700">
        {renderInline(line)}
      </p>
    );
  });

  flushList("end");

  return <div className={`text-sm ${className}`}>{elements}</div>;
}
