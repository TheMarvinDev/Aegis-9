/* AEGIS-9 — small, dependency-free Markdown renderer with syntax highlighting.
   All text is escaped first. Only tags built here can reach the DOM. */
(function () {
  'use strict';

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
  }

  /* ---------------------------------------------------------------- highlighting */

  const LANG_ALIASES = {
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    ts: 'javascript', tsx: 'javascript',
    py: 'python', sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash',
    jsonc: 'json', scss: 'css', htm: 'html', xml: 'html', svg: 'html', plaintext: 'text',
  };

  const JS_RE = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(\b(?:abstract|as|async|await|break|case|catch|class|const|continue|debugger|declare|default|delete|do|else|enum|export|extends|finally|for|from|function|if|implements|import|in|instanceof|interface|keyof|let|namespace|new|of|private|protected|public|readonly|return|satisfies|static|super|switch|this|throw|try|type|typeof|var|void|while|with|yield)\b)|(\b(?:true|false|null|undefined|NaN|Infinity)\b)|(\b\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|([A-Za-z_$][\w$]*(?=\s*\())|(\b[A-Z][A-Za-z0-9_]*\b)/g;
  const JS_CLASSES = ['tok-comment', 'tok-string', 'tok-keyword', 'tok-builtin', 'tok-number', 'tok-function', 'tok-builtin'];

  const PY_RE = /(#[^\n]*)|((?:[rRbBuUfF]{0,2})(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'))|(@[A-Za-z_]\w*)|(\b(?:and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield)\b)|(\b(?:True|False|None)\b)|(\b\d[\d_]*(?:\.\d+)?\b)|([A-Za-z_]\w*(?=\s*\())|(\b(?:self|cls)\b)/g;
  const PY_CLASSES = ['tok-comment', 'tok-string', 'tok-function', 'tok-keyword', 'tok-builtin', 'tok-number', 'tok-function', 'tok-variable'];

  const BASH_RE = /(#[^\n]*)|("(?:\\.|[^"\\])*"|'[^']*')|(\b(?:if|then|else|elif|fi|for|in|do|done|while|case|esac|function|return|exit|export|local|readonly|set|source|alias)\b)|(\$\{[^}\n]+\}|\$[A-Za-z_]\w*|\$[0-9@#?*!-])|(\b(?:curl|grep|sed|awk|npm|npx|node|python3?|pip|git|cd|ls|cat|cp|mv|rm|mkdir|chmod|docker|make|sudo|echo)\b)|(-{1,2}[A-Za-z][\w-]*)|(\b\d+\b)/g;
  const BASH_CLASSES = ['tok-comment', 'tok-string', 'tok-keyword', 'tok-variable', 'tok-function', 'tok-property', 'tok-number'];

  const JSON_RE = /("(?:\\.|[^"\\\n])*")(?=\s*:)|("(?:\\.|[^"\\\n])*")|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b/g;
  const JSON_CLASSES = ['tok-property', 'tok-string', 'tok-number', 'tok-keyword'];

  const CSS_RE = /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(@[\w-]+)|([\w-]+)(?=\s*:)|(-?\b\d*\.?\d+(?:px|rem|em|%|vh|vw|dvh|s|ms|deg|fr)?\b)|([{}():;,])/g;
  const CSS_CLASSES = ['tok-comment', 'tok-string', 'tok-keyword', 'tok-property', 'tok-number', 'tok-punct'];

  const HTML_RE = /(<!--[\s\S]*?-->)|(<\/?)([A-Za-z][\w:-]*)|([A-Za-z_:][\w:.-]*)(?=\s*=)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\/?>)/g;
  const HTML_CLASSES = ['tok-comment', 'tok-punct', 'tok-tag', 'tok-attr', 'tok-string', 'tok-punct'];

  const GENERIC_RE = /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b\d[\d_]*(?:\.\d+)?\b)/g;
  const GENERIC_CLASSES = ['tok-comment', 'tok-string', 'tok-number'];

  function runRules(code, regex, classes) {
    let out = '';
    let last = 0;
    let match;
    regex.lastIndex = 0;
    while ((match = regex.exec(code)) !== null) {
      if (match[0].length === 0) { regex.lastIndex += 1; continue; }
      out += escapeHTML(code.slice(last, match.index));
      let cls = 'tok-punct';
      for (let group = 1; group < match.length; group += 1) {
        if (match[group] !== undefined) { cls = classes[group - 1]; break; }
      }
      out += '<span class="' + cls + '">' + escapeHTML(match[0]) + '</span>';
      last = match.index + match[0].length;
    }
    out += escapeHTML(code.slice(last));
    return out;
  }

  function highlight(code, rawLang) {
    const requested = String(rawLang || 'text').toLowerCase();
    const lang = LANG_ALIASES[requested] || requested;
    switch (lang) {
      case 'javascript': return runRules(code, JS_RE, JS_CLASSES);
      case 'python': return runRules(code, PY_RE, PY_CLASSES);
      case 'bash': return runRules(code, BASH_RE, BASH_CLASSES);
      case 'json': return runRules(code, JSON_RE, JSON_CLASSES);
      case 'css': return runRules(code, CSS_RE, CSS_CLASSES);
      case 'html': return runRules(code, HTML_RE, HTML_CLASSES);
      case 'text': return escapeHTML(code);
      default: return runRules(code, GENERIC_RE, GENERIC_CLASSES);
    }
  }

  function codeBlockHTML(code, rawLang) {
    const lang = String(rawLang || 'text').toLowerCase() || 'text';
    const label = lang === 'text' ? 'text' : (LANG_ALIASES[lang] || lang);
    return (
      '<div class="code-block">' +
        '<div class="code-head">' +
          '<span class="code-lang">' + escapeHTML(label) + '</span>' +
          '<button class="copy-code-btn" type="button" data-action="copy-code" aria-label="Copy code">' +
            '<svg class="icon" aria-hidden="true"><use href="#i-copy"></use></svg><span>Copy code</span>' +
          '</button>' +
        '</div>' +
        '<pre><code>' + highlight(code, rawLang) + '</code></pre>' +
      '</div>'
    );
  }

  /* --------------------------------------------------------------------- inline */

  function renderInline(raw) {
    let text = escapeHTML(raw);
    const codeSpans = [];

    text = text.replace(/`([^`\n]+)`/g, (_, code) => {
      const token = '\u0000C' + codeSpans.length + '\u0000';
      codeSpans.push('<code>' + code + '</code>');
      return token;
    });

    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, url) => {
      if (!/^(https?:\/\/|mailto:|#)/i.test(url)) return label;
      return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
    });

    text = text.replace(/\*\*\*([^*\n]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    text = text.replace(/(^|[^\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
    text = text.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

    text = text.replace(/\u0000C(\d+)\u0000/g, (_, index) => codeSpans[Number(index)]);
    return text;
  }

  /* --------------------------------------------------------------------- blocks */

  const FENCE_RE = /^\s*```\s*([\w.+#-]*)\s*$/;
  const HEADING_RE = /^\s{0,3}(#{1,4})\s+(.+?)\s*#*\s*$/;
  const HR_RE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
  const QUOTE_RE = /^\s{0,3}>\s?/;
  const LIST_ITEM_RE = /^\s*(?:[-*+]|\d+\.)\s+(.*)$/;
  const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/;

  function isTableSeparator(line) {
    return TABLE_SEP_RE.test(line || '');
  }

  function isTableStart(lines, index) {
    return Boolean(lines[index] && lines[index].includes('|') && isTableSeparator(lines[index + 1]));
  }

  function isBlockStart(lines, index) {
    const line = lines[index] || '';
    return (
      FENCE_RE.test(line) || HEADING_RE.test(line) || HR_RE.test(line) ||
      QUOTE_RE.test(line) || LIST_ITEM_RE.test(line) || isTableStart(lines, index)
    );
  }

  function splitTableRow(line) {
    let row = line.trim();
    if (row.startsWith('|')) row = row.slice(1);
    if (row.endsWith('|')) row = row.slice(0, -1);
    return row.split('|').map((cell) => cell.trim());
  }

  function tableHTML(header, rows) {
    const head = header.map((cell) => '<th>' + renderInline(cell) + '</th>').join('');
    const body = rows.map((row) => {
      const cells = header.map((_, index) => '<td>' + renderInline(row[index] || '') + '</td>').join('');
      return '<tr>' + cells + '</tr>';
    }).join('');
    return '<div class="table-wrap"><table><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>';
  }

  function renderMarkdown(raw) {
    const source = String(raw ?? '').replace(/\r\n?/g, '\n');
    const lines = source.split('\n');
    let html = '';
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (!line.trim()) { i += 1; continue; }

      const fence = line.match(FENCE_RE);
      if (fence) {
        const lang = fence[1] || 'text';
        const codeLines = [];
        i += 1;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
          codeLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        html += codeBlockHTML(codeLines.join('\n'), lang);
        continue;
      }

      const heading = line.match(HEADING_RE);
      if (heading) {
        const level = heading[1].length;
        html += '<h' + level + '>' + renderInline(heading[2]) + '</h' + level + '>';
        i += 1;
        continue;
      }

      if (HR_RE.test(line)) { html += '<hr>'; i += 1; continue; }

      if (isTableStart(lines, i)) {
        const header = splitTableRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|') && !FENCE_RE.test(lines[i]) && !QUOTE_RE.test(lines[i])) {
          rows.push(splitTableRow(lines[i]));
          i += 1;
        }
        html += tableHTML(header, rows);
        continue;
      }

      if (QUOTE_RE.test(line)) {
        const quoteLines = [];
        while (i < lines.length && QUOTE_RE.test(lines[i])) {
          quoteLines.push(lines[i].replace(QUOTE_RE, ''));
          i += 1;
        }
        html += '<blockquote>' + renderMarkdown(quoteLines.join('\n')) + '</blockquote>';
        continue;
      }

      if (LIST_ITEM_RE.test(line)) {
        const ordered = /^\s*\d+\.\s+/.test(line);
        const items = [];
        while (i < lines.length) {
          const item = lines[i].match(LIST_ITEM_RE);
          if (!item) break;
          if (/^\s*\d+\.\s+/.test(lines[i]) !== ordered) break;
          let itemText = item[1];
          i += 1;
          while (
            i < lines.length && lines[i].trim() && /^\s+\S/.test(lines[i]) &&
            !LIST_ITEM_RE.test(lines[i]) && !FENCE_RE.test(lines[i]) && !QUOTE_RE.test(lines[i])
          ) {
            itemText += ' ' + lines[i].trim();
            i += 1;
          }
          items.push('<li>' + renderInline(itemText) + '</li>');
        }
        html += ordered ? '<ol>' + items.join('') + '</ol>' : '<ul>' + items.join('') + '</ul>';
        continue;
      }

      const paragraph = [line.trim()];
      i += 1;
      while (i < lines.length && lines[i].trim() && !isBlockStart(lines, i)) {
        paragraph.push(lines[i].trim());
        i += 1;
      }
      html += '<p>' + paragraph.map(renderInline).join('<br>') + '</p>';
    }

    return html;
  }

  window.AegisMarkdown = { escapeHTML, renderInline, renderMarkdown, highlight };
})();
