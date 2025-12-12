<div align="center">

<img src="public/tabshift-logo.svg" alt="TabShift" width="280" />

### AI-Powered Writing Assistant

<img src="https://img.shields.io/badge/React-18.2-61DAFB?style=for-the-badge&logo=react&logoColor=white" alt="React" />
<img src="https://img.shields.io/badge/TypeScript-5.3-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
<img src="https://img.shields.io/badge/OpenAI-GPT--4%20%2F%20GPT--5-412991?style=for-the-badge&logo=openai&logoColor=white" alt="OpenAI" />
<img src="https://img.shields.io/badge/Draft.js-0.11-1DA1F2?style=for-the-badge" alt="Draft.js" />

---

*Write smarter. Create faster. Let AI amplify your words.*

</div>

---

## What is TabShift?

TabShift is a modern, AI-enhanced document editor that combines the familiarity of traditional word processing with the power of intelligent autocomplete. Press **Tab** to accept AI suggestions that match your writing style—whether you're drafting emails, essays, poetry, or code documentation.

<div align="center">

| Smart Autocomplete | AI Chat Assistant | Document Context |
|:---:|:---:|:---:|
| Context-aware suggestions that adapt to your writing style, tone, and document type | Chat with AI about your documents, ask questions, get rewrites | Import files and @ mention them in conversations |

</div>

---

## Features

### Rich Text Editing
- Full formatting: **bold**, *italic*, underline, strikethrough
- Multiple font families and sizes
- Text colors and highlighting
- Headers, lists, blockquotes, and code blocks
- Tables, images, and links

### AI-Powered Writing

#### Smart Autocomplete
Press **Tab** to accept intelligent suggestions that:
- **Analyze your document** to understand type (essay, email, story, poem, etc.)
- **Match your writing style** (formal, casual, technical, creative)
- **Detect patterns** in poetry (rhyme, meter) and maintain them
- **Continue naturally** without breaking your flow

#### Three Autocomplete Modes
| Mode | Description |
|------|-------------|
| **Sentence Completion** | Complete your current thought |
| **Paragraph Completion** | Expand with a few sentences |
| **Shakespeare Mode** | Extended creative writing |

### AI Chat Assistant
- Ask questions about your document
- Request rewrites with different tones
- **@ mention** uploaded documents to include them in context
- Insert AI responses directly into your editor

### Document Management
- Upload files: TXT, DOCX, PDF, Markdown, and more
- **PDF text extraction** with paragraph preservation
- Browse folders like an IDE
- Import files from directory tree
- Drag & drop support

### Export Options
- **PDF** with proper formatting
- **Word Document** (.docx)
- **Markdown** (.md)
- **HTML** with styles
- **Plain Text** (.txt)
- **Print** directly

---

## Getting Started

### Prerequisites
- Node.js 18+
- npm or yarn
- OpenAI API key

### Installation

```bash
# Clone the repository
git clone https://github.com/your-username/keystroke.git
cd keystroke

# Install dependencies
npm install

# Create environment file
echo "REACT_APP_OPENAI_API_KEY=your_api_key_here" > .env

# Start development server
npm start
```

The app will open at [http://localhost:3000](http://localhost:3000)

---

## Interface

```
+-------------------------------------------------------------------+
|  TabShift   [Create New] | [Undo][Redo] [Font] [B][I][U] ...      |
+----------+---------------------------------+----------------------+
|          |                                 |                      |
| Sources  |         Document Editor         |    AI Chat           |
|  Panel   |                                 |    Assistant         |
|          |   Start typing and press Tab    |                      |
|  Files   |   to accept AI suggestions...   |  Draft anything,     |
|  Docs    |                                 |  ask anything,       |
|          |                                 |  @ to mention docs   |
|          |                                 |                      |
+----------+---------------------------------+----------------------+
```

---

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Tab` | Accept AI suggestion |
| `Escape` | Dismiss suggestion |
| `Cmd + Z` | Undo |
| `Cmd + Shift + Z` | Redo |
| `Cmd + B` | Bold |
| `Cmd + I` | Italic |
| `Cmd + U` | Underline |

---

## Tech Stack

- **Frontend**: React 18, TypeScript
- **Editor**: Draft.js with custom decorators
- **Styling**: Emotion (styled-components)
- **AI**: OpenAI GPT-4 / GPT-5 API
- **PDF**: jsPDF (export), pdf.js (import)
- **Word**: docx.js (export), mammoth (import)

---

## Project Structure

```
src/
├── App.tsx              # Main app layout, panels, routing
├── components/
│   └── TextEditor.tsx   # Editor, toolbar, AI integration
├── contexts/            # React contexts
├── styles/              # Global styles
└── types/               # TypeScript definitions
```

---

## Roadmap

- [ ] Cloud sync & collaboration
- [ ] Voice-to-text input
- [ ] Template library
- [ ] Plugin system
- [ ] Mobile responsive design
- [ ] Offline mode with local AI

---

## License

MIT License - feel free to use this project for personal or commercial purposes.

---

<div align="center">

**Built with love and AI**

[Report Bug](https://github.com/your-username/keystroke/issues) · [Request Feature](https://github.com/your-username/keystroke/issues)

</div>
