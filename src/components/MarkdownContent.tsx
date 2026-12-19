import React from 'react';
import {
  parseInlineMarkdownTokens,
  parseMarkdownBlocks,
  type MarkdownInlineToken,
} from '../utils/kuzipa';

export function renderInlineMarkdown(text: string): React.ReactNode {
  const tokens: MarkdownInlineToken[] = parseInlineMarkdownTokens(text);
  if (tokens.length === 0) return text;

  return tokens.map((token, idx) => {
    switch (token.type) {
      case 'bold':
        return (
          <strong key={idx} className="font-semibold text-slate-950">
            {token.text}
          </strong>
        );
      case 'italic':
        return (
          <em key={idx} className="italic text-slate-800">
            {token.text}
          </em>
        );
      case 'code':
        return (
          <code
            key={idx}
            className="rounded bg-slate-200/75 px-1.5 py-0.5 text-[12px] font-mono text-slate-900 break-words"
          >
            {token.text}
          </code>
        );
      case 'link':
        return (
          <a
            key={idx}
            href={token.href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[#1E3A5F] underline underline-offset-2 hover:text-[#162C49] break-all"
          >
            {token.text}
          </a>
        );
      case 'text':
      default:
        return <React.Fragment key={idx}>{token.text}</React.Fragment>;
    }
  });
}

interface MarkdownContentProps {
  text: string;
  className?: string;
}

export function MarkdownContent({ text, className = 'text-sm text-slate-900' }: MarkdownContentProps) {
  const blocks = parseMarkdownBlocks(text);
  if (blocks.length === 0) {
    return <p className={`leading-relaxed break-words ${className}`}>{text}</p>;
  }

  return (
    <div className={`space-y-2.5 leading-relaxed break-words [overflow-wrap:anywhere] min-w-0 max-w-full ${className}`}>
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'heading': {
            const headingClasses =
              block.level === 1
                ? 'font-display text-base font-semibold text-slate-950 pt-1 first:pt-0 leading-snug break-words'
                : block.level === 2
                  ? 'font-display text-[15px] font-semibold text-slate-950 pt-1 first:pt-0 leading-snug break-words'
                  : 'text-sm font-semibold text-slate-900 pt-0.5 first:pt-0 leading-snug break-words';
            return (
              <h3 key={index} className={headingClasses}>
                {renderInlineMarkdown(block.text)}
              </h3>
            );
          }
          case 'unordered_list':
            return (
              <ul key={index} className="list-disc pl-5 space-y-1.5 leading-relaxed min-w-0">
                {block.items.map((item, itemIdx) => (
                  <li key={itemIdx} className="pl-0.5 break-words [overflow-wrap:anywhere]">
                    {renderInlineMarkdown(item)}
                  </li>
                ))}
              </ul>
            );
          case 'ordered_list':
            return (
              <ol key={index} className="list-decimal pl-5 space-y-1.5 leading-relaxed min-w-0">
                {block.items.map((item, itemIdx) => (
                  <li key={itemIdx} className="pl-0.5 break-words [overflow-wrap:anywhere]">
                    {renderInlineMarkdown(item)}
                  </li>
                ))}
              </ol>
            );
          case 'code_block':
            return (
              <div key={index} className="max-w-full overflow-x-auto rounded-lg bg-slate-900">
                <pre className="text-slate-100 px-3.5 py-2.5 text-xs font-mono leading-relaxed w-max min-w-full">
                  <code>{block.code}</code>
                </pre>
              </div>
            );
          case 'blockquote':
            return (
              <blockquote
                key={index}
                className="border-l-2 border-[#1E3A5F]/40 pl-3 text-slate-700 italic leading-relaxed break-words"
              >
                {renderInlineMarkdown(block.text)}
              </blockquote>
            );
          case 'hr':
            return <hr key={index} className="border-slate-200 my-1" />;
          case 'paragraph':
          default:
            return (
              <p key={index} className="leading-relaxed break-words [overflow-wrap:anywhere]">
                {renderInlineMarkdown(block.text)}
              </p>
            );
        }
      })}
    </div>
  );
}
