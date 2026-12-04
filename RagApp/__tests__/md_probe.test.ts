import {chunkPages} from '../src/ingest/chunker';
it('probe', () => {
  const md = `---\ntitle: Guide\ntags: [a]\n---\n# Setup\n\nSee [the docs](https://example.com/docs) and ![diagram of flow](img/flow.png).\n\n\`\`\`bash\n# install deps\nnpm install\n\n# run\nnpm start\n\`\`\`\n\n- item one\n  - nested item\n1. step\n\n- [x] done task\n\n<details><summary>More</summary>hidden text</details>\n\nTotal = $a^2 + b^2$ and footnote[^1].\n\n[^1]: The note.\n\n> quoted line\n\n| A | B |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n`;
  chunkPages([{page: 1, text: md}], {chunkSize: 200, overlap: 30}).forEach(c => console.log(`### [${c.heading}]\n${c.text}`));
});
