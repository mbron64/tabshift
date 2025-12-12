import React, { useState, useCallback, createContext, useContext, useRef, useEffect, useMemo } from 'react';
import { Editor, EditorState, RichUtils, Modifier, ContentBlock, getDefaultKeyBinding, getVisibleSelectionRect, SelectionState, ContentState } from 'draft-js';
import { Map as ImmutableMap } from 'immutable';
import styled from '@emotion/styled';
import 'draft-js/dist/Draft.css';
import OpenAI from 'openai';
import debounce from 'lodash/debounce';

type BlockDataKey = 'textAlign' | 'fontFamily' | 'fontSize' | 'color';

interface BlockData {
  textAlign?: string;
  fontFamily?: string;
  fontSize?: string;
  color?: string;
}

interface Suggestion {
  text: string;
  startOffset: number;
  endOffset: number;
}

type AutocompleteMode = 'sentence' | 'medium' | 'shakespeare';

export interface EditorContextType {
  editorState: EditorState;
  setEditorState: (state: EditorState) => void;
  handleKeyCommand: (command: string, editorState: EditorState) => 'handled' | 'not-handled';
  handleBeforeInput: (chars: string) => 'handled' | 'not-handled';
  toggleInlineStyle: (style: string) => void;
  toggleBlockType: (blockType: string) => void;
  toggleTextAlign: (align: string) => void;
  toggleFontFamily: (font: string) => void;
  toggleFontSize: (size: string) => void;
  toggleColor: (color: string) => void;
  setCustomFontSize: (size: number) => void;
  insertText: (text: string) => void;
  replaceText: (text: string) => void;
  undo: () => void;
  redo: () => void;
  addToChat?: (text: string) => void;
  suggestion: Suggestion | null;
  setSuggestion: (suggestion: Suggestion | null) => void;
  autocompleteMode: AutocompleteMode;
  setAutocompleteMode: (mode: AutocompleteMode) => void;
}

interface ZoomContextType {
  zoom: number;
  setZoom: (zoom: number | ((prev: number) => number)) => void;
}

interface ToolbarProps {
  onTogglePanel: () => void;
  isPanelOpen: boolean;
}

export const EditorContext = createContext<EditorContextType | null>(null);
const ZoomContext = createContext<ZoomContextType | null>(null);

const EditorContainer = styled.div<{ zoom: number }>`
  height: 100%;
  display: flex;
  flex-direction: column;

  .DraftEditor-root {
    min-height: 300px;
    height: 100%;
    transform: scale(${props => props.zoom});
    transform-origin: top left;
    width: ${props => 100 / props.zoom}%;
    cursor: text;
  }

  .DraftEditor-editorContainer {
    min-height: inherit;
    height: 100%;
  }

  .public-DraftEditor-content {
    min-height: inherit;
    height: 100%;
  }
  
  .text-left {
    text-align: left;
  }
  
  .text-center {
    text-align: center;
  }
  
  .text-right {
    text-align: right;
  }
  
  .font-arial {
    font-family: Arial, sans-serif;
  }
  
  .font-times {
    font-family: 'Times New Roman', Times, serif;
  }
  
  .font-georgia {
    font-family: Georgia, serif;
  }
  
  .font-courier {
    font-family: 'Courier New', Courier, monospace;
  }
  
  .size-small {
    font-size: 12px;
  }
  
  .size-normal {
    font-size: 16px;
  }
  
  .size-large {
    font-size: 20px;
  }
  
  .size-huge {
    font-size: 24px;
  }

  .color-black { color: black; }
  .color-red { color: #e53935; }
  .color-blue { color: #1e88e5; }
  .color-green { color: #43a047; }
  .color-purple { color: #8e24aa; }
  .color-custom { }

  .FONTSIZE-8 { font-size: 8px; }
  .FONTSIZE-9 { font-size: 9px; }
  .FONTSIZE-10 { font-size: 10px; }
  .FONTSIZE-11 { font-size: 11px; }
  .FONTSIZE-12 { font-size: 12px; }
  .FONTSIZE-14 { font-size: 14px; }
  .FONTSIZE-16 { font-size: 16px; }
  .FONTSIZE-18 { font-size: 18px; }
  .FONTSIZE-20 { font-size: 20px; }
  .FONTSIZE-22 { font-size: 22px; }
  .FONTSIZE-24 { font-size: 24px; }
  .FONTSIZE-26 { font-size: 26px; }
  .FONTSIZE-28 { font-size: 28px; }
  .FONTSIZE-36 { font-size: 36px; }
  .FONTSIZE-48 { font-size: 48px; }
  .FONTSIZE-72 { font-size: 72px; }

  .HIGHLIGHT-YELLOW { background-color: #fff9c4; }
  .HIGHLIGHT-GREEN { background-color: #c8e6c9; }
  .HIGHLIGHT-BLUE { background-color: #bbdefb; }

  .SUBSCRIPT {
    vertical-align: sub;
    font-size: smaller;
  }

  .SUPERSCRIPT {
    vertical-align: super;
    font-size: smaller;
  }

  blockquote {
    border-left: 3px solid #e0e0e0;
    margin: 1em 0;
    padding-left: 1em;
    font-style: italic;
    color: #666;
  }

  .public-DraftStyleDefault-pre {
    background-color: #f5f5f5;
    padding: 1em;
    border-radius: 4px;
    font-family: 'Courier New', Courier, monospace;
    margin: 1em 0;
  }

  .public-DraftStyleDefault-indent1 {
    margin-left: 2em;
  }

  .public-DraftStyleDefault-indent2 {
    margin-left: 4em;
  }

  .public-DraftStyleDefault-indent3 {
    margin-left: 6em;
  }
`;

const ToolbarContainer = styled.div`
  display: flex;
  gap: 4px;
  flex-wrap: nowrap;
  align-items: center;
  position: relative;
  padding: 0.35rem;
  width: 100%;
  min-height: 40px;
  background: white;
`;

const ToolbarCenter = styled.div`
  display: flex;
  gap: 3px;
  flex: 1;
  align-items: center;
  justify-content: flex-start;
  overflow-x: auto;
  scrollbar-width: none;
  -ms-overflow-style: none;
  
  &::-webkit-scrollbar {
    display: none;
  }
`;

const ToolbarRight = styled.div`
  display: flex;
  gap: 4px;
  align-items: center;
  margin-left: auto;
  padding-left: 8px;
  border-left: 1px solid #e0e0e0;
`;

const ToolbarGroup = styled.div`
  display: flex;
  gap: 3px;
  padding: 0 4px;
  border-right: 1px solid #e0e0e0;
  flex-shrink: 0;
  align-items: center;
  height: 28px;
  
  &:last-child {
    border-right: none;
    padding-right: 0;
  }

  &:first-of-type {
    padding-left: 0;
  }
`;

const ToolbarButton = styled.button`
  padding: 3px 8px;
  background: white;
  border: 1px solid #d0d0d0;
  border-radius: 4px;
  cursor: pointer;
  font-size: 13px;
  min-width: 32px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  
  &:hover {
    background: #f0f0f0;
  }
  
  &.active {
    background: #e3e3e3;
  }
`;

const ToolbarSelect = styled.select`
  padding: 2px 6px;
  background: white;
  border: 1px solid #d0d0d0;
  border-radius: 4px;
  cursor: pointer;
  font-size: 13px;
  min-width: 100px;
  height: 24px;
`;

const ToolbarInput = styled.input`
  padding: 2px 6px;
  background: white;
  border: 1px solid #d0d0d0;
  border-radius: 4px;
  cursor: pointer;
  font-size: 13px;
  width: 48px;
  height: 24px;
  
  &[type="color"] {
    padding: 1px 2px;
    width: 32px;
  }
  
  &[type="number"] {
    width: 54px;
  }
`;

const ZoomContainer = styled.div`
  display: flex;
  align-items: center;
  gap: 3px;
  
  span {
    min-width: 40px;
    text-align: center;
    font-size: 13px;
  }
`;

const AIToggleButton = styled(ToolbarButton)`
  background: linear-gradient(120deg, #2196F3, #1565C0);
  color: white;
  border: none;
  font-family: 'Space Grotesk', sans-serif;
  font-weight: 600;
  letter-spacing: -0.3px;
  padding: 4px 12px;
  height: 24px;
  font-size: 12px;
  transition: all 0.3s ease;
  
  &:hover {
    background: linear-gradient(120deg, #1E88E5, #0D47A1);
    transform: translateY(-1px);
    box-shadow: 0 2px 4px rgba(33, 150, 243, 0.2);
  }
  
  &.active {
    background: linear-gradient(120deg, #1976D2, #0D47A1);
    box-shadow: inset 0 2px 4px rgba(0, 0, 0, 0.1);
    transform: translateY(1px);
  }
`;

const DropdownContent = styled.div<{ isOpen: boolean }>`
  display: ${props => props.isOpen ? 'block' : 'none'};
  position: absolute;
  top: 100%;
  right: 0;
  background-color: white;
  border: 1px solid #e0e0e0;
  border-radius: 4px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  z-index: 1000;
  min-width: 200px;
  padding: 0.5rem;
`;

const DropdownGroup = styled.div`
  padding: 0.5rem;
  border-bottom: 1px solid #e0e0e0;

  &:last-child {
    border-bottom: none;
  }
`;

const DropdownButton = styled(ToolbarButton)`
  width: 100%;
  justify-content: flex-start;
  text-align: left;
  padding: 0.5rem 1rem;
  border: none;
  
  &:hover {
    background-color: #f5f5f5;
  }
`;

const MoreToolsContainer = styled.div`
  position: relative;
  margin-left: auto;
  margin-right: 10px;
`;

const MoreToolsButton = styled(ToolbarButton)`
  display: flex;
  align-items: center;
  gap: 4px;
  background: #f8f9fa;
  border-color: #e0e0e0;
  
  &:hover {
    background: #f0f0f0;
  }
  
  &.active {
    background: #e3e3e3;
  }
`;

const ToolbarDropdown = styled.div`
  position: relative;
  display: inline-block;
`;

const DropdownMenu = styled.div<{ isOpen: boolean }>`
  position: absolute;
  top: 100%;
  left: 0;
  background: white;
  border: 1px solid #d0d0d0;
  border-radius: 3px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  display: ${props => props.isOpen ? 'block' : 'none'};
  z-index: 1000;
  min-width: 160px;
  padding: 3px;
  margin-top: 2px;
`;

const DropdownItem = styled(ToolbarButton)`
  width: 100%;
  justify-content: flex-start;
  border: none;
  border-radius: 2px;
  padding: 4px 8px;
  height: 24px;
  font-size: 12px;
  
  &:hover {
    background: #f0f0f0;
  }
`;

const ColorPickerDropdown = styled(DropdownMenu)`
  width: 200px;
  padding: 8px;
`;

const ColorSection = styled.div`
  margin-bottom: 12px;

  &:last-child {
    margin-bottom: 0;
  }
`;

const ColorSectionTitle = styled.div`
  font-size: 12px;
  color: #666;
  margin-bottom: 4px;
  padding: 0 4px;
`;

const ColorGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 4px;
`;

const ColorButton = styled.button<{ color: string; isText?: boolean }>`
  width: 100%;
  aspect-ratio: 1;
  border: 1px solid #e0e0e0;
  border-radius: 4px;
  cursor: pointer;
  background-color: ${props => props.color};
  ${props => props.isText && `
    &::after {
      content: 'A';
      color: ${props.color};
      font-size: 12px;
      font-weight: bold;
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100%;
      background: white;
    }
  `}

  &:hover {
    border-color: #2196F3;
  }
`;

const CustomColorSection = styled.div`
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid #e0e0e0;
`;

const FloatingButtonContainer = styled.div`
  position: absolute;
  display: flex;
  gap: 6px;
  z-index: 1000;
  opacity: 0;
  transform: translateY(4px) translateX(-50%);
  transition: all 0.1s ease-out;
  pointer-events: none;

  &.visible {
    opacity: 1;
    transform: translateY(0) translateX(-50%);
    pointer-events: auto;
  }
`;

const FloatingButton = styled.button`
  background: linear-gradient(120deg, #2196F3, #1565C0);
  color: white;
  border: none;
  border-radius: 20px;
  padding: 6px 12px;
  font-size: 13px;
  cursor: pointer;
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: inherit;
  gap: 4px;
  font-weight: 500;
  transition: all 0.1s ease-out;
  white-space: nowrap;

  &:hover {
    background: linear-gradient(120deg, #1E88E5, #0D47A1);
    transform: scale(1.05);
  }

  &:active {
    transform: scale(0.95);
  }

  &:disabled {
    opacity: 0.7;
    cursor: wait;
  }
`;

const RewriteButton = styled(FloatingButton)`
  background: linear-gradient(120deg, #9C27B0, #7B1FA2);

  &:hover {
    background: linear-gradient(120deg, #8E24AA, #6A1B9A);
  }
`;

const RewriteMenuContainer = styled.div`
  display: flex;
  gap: 4px;
  align-items: center;
`;

const RewriteOptionButton = styled.button<{ variant?: 'flow' | 'formal' | 'custom' }>`
  background: ${props => {
    switch (props.variant) {
      case 'flow': return 'linear-gradient(120deg, #9C27B0, #7B1FA2)';
      case 'formal': return 'linear-gradient(120deg, #673AB7, #512DA8)';
      case 'custom': return 'linear-gradient(120deg, #607D8B, #455A64)';
      default: return 'linear-gradient(120deg, #9C27B0, #7B1FA2)';
    }
  }};
  color: white;
  border: none;
  border-radius: 16px;
  padding: 5px 10px;
  font-size: 12px;
  cursor: pointer;
  font-family: inherit;
  font-weight: 500;
  transition: all 0.15s ease-out;
  white-space: nowrap;

  &:hover {
    transform: scale(1.05);
    filter: brightness(1.1);
  }

  &:active {
    transform: scale(0.95);
  }

  &:disabled {
    opacity: 0.7;
    cursor: wait;
  }
`;

const CustomPromptContainer = styled.div`
  display: flex;
  gap: 4px;
  align-items: center;
  background: white;
  border-radius: 20px;
  padding: 4px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
`;

const CustomPromptInput = styled.input`
  border: none;
  outline: none;
  padding: 4px 8px;
  font-size: 12px;
  font-family: inherit;
  width: 160px;
  border-radius: 16px;
  background: #f5f5f5;

  &::placeholder {
    color: #999;
  }
`;

const CustomPromptSubmit = styled.button`
  background: linear-gradient(120deg, #9C27B0, #7B1FA2);
  color: white;
  border: none;
  border-radius: 12px;
  padding: 4px 10px;
  font-size: 11px;
  cursor: pointer;
  font-family: inherit;
  font-weight: 500;
  transition: all 0.1s ease-out;

  &:hover {
    filter: brightness(1.1);
  }

  &:disabled {
    opacity: 0.7;
    cursor: wait;
  }
`;

const BackButton = styled.button`
  background: transparent;
  border: none;
  color: #666;
  cursor: pointer;
  padding: 4px;
  display: flex;
  align-items: center;
  font-size: 14px;
  transition: color 0.1s;

  &:hover {
    color: #333;
  }
`;

const SelectionTooltip = styled.div<{ visible: boolean }>`
  position: absolute;
  background: rgba(33, 150, 243, 0.1);
  border: 1px solid rgba(33, 150, 243, 0.2);
  border-radius: 4px;
  padding: 2px;
  pointer-events: none;
  transition: opacity 0.2s ease;
  opacity: ${props => props.visible ? 1 : 0};
`;

const ViewModeButton = styled(ToolbarButton)<{ active?: boolean }>`
  background: ${props => props.active ? '#e3e3e3' : 'white'};
  min-width: 32px;
  
  &:hover {
    background: ${props => props.active ? '#d1d1d1' : '#f0f0f0'};
  }
`;

const CountBadge = styled.div`
  font-size: 12px;
  color: #666;
  padding: 3px 8px;
  background: #f5f5f5;
  border-radius: 4px;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 24px;
`;

const InlineSuggestion = styled.span`
  opacity: 0.5;
  background: transparent;
  pointer-events: none;
  user-select: none;
  position: relative;
  padding: inherit;
  font-family: inherit;
  font-size: inherit;
  line-height: inherit;
  white-space: pre-wrap;
  word-wrap: break-word;
  word-break: break-word;
  color: #666;
  display: inline;
`;

const PrintContainer = styled.div`
  display: none;

  @media print {
    /* Reset all print styles first */
    * {
      visibility: hidden !important;
      background: none !important;
    }

    /* Hide browser-added headers and footers */
    @page {
      size: A4;
      margin: 2cm;
      /* Remove headers and footers */
      marks: none;
    }

    @page :first {
      margin-top: 2cm;
    }

    /* Show only the print container */
    & {
      display: block !important;
      visibility: visible !important;
      position: absolute !important;
      left: 0 !important;
      top: 0 !important;
      width: 100% !important;
      height: auto !important;
      overflow: visible !important;
      background: white !important;
      min-height: 0 !important;
    }

    /* Show the content within the print container */
    & > * {
      visibility: visible !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }

    /* Typography */
    body {
      font-family: 'Times New Roman', Times, serif !important;
      font-size: 12pt !important;
      line-height: 1.5 !important;
      color: black !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      margin: 0 !important;
      padding: 0 !important;
    }

    /* Headers */
    h1 { font-size: 24pt !important; margin: 24pt 0 12pt !important; }
    h2 { font-size: 20pt !important; margin: 20pt 0 10pt !important; }
    h3 { font-size: 16pt !important; margin: 16pt 0 8pt !important; }

    /* Block elements */
    p { margin: 12pt 0 !important; }
    
    blockquote {
      margin: 12pt 24pt !important;
      font-style: italic !important;
      border-left: 3pt solid #ccc !important;
      padding-left: 12pt !important;
    }

    pre {
      background: #f5f5f5 !important;
      padding: 12pt !important;
      border-radius: 4pt !important;
      font-family: 'Courier New', Courier, monospace !important;
      white-space: pre-wrap !important;
      margin: 12pt 0 !important;
    }

    /* Lists */
    ul, ol {
      margin: 12pt 0 !important;
      padding-left: 24pt !important;
    }

    li {
      margin: 6pt 0 !important;
    }

    /* Tables */
    table {
      border-collapse: collapse !important;
      width: 100% !important;
      margin: 12pt 0 !important;
      page-break-inside: avoid !important;
    }

    th, td {
      border: 1pt solid #ccc !important;
      padding: 6pt !important;
    }

    /* Page breaks */
    h1, h2, h3, h4, table, figure {
      page-break-after: avoid !important;
      page-break-inside: avoid !important;
    }

    /* Links */
    a {
      text-decoration: underline !important;
      color: black !important;
    }
  }
`;

const AutocompleteSelect = styled(ToolbarSelect)`
  min-width: 150px;
  font-size: 12px;
`;

const Toolbar: React.FC<ToolbarProps> = ({ 
  onTogglePanel, 
  isPanelOpen
}) => {
  const context = useContext(EditorContext);
  if (!context) throw new Error('Toolbar must be used within EditorProvider');
  
  const { 
    editorState,
    setEditorState,
    toggleInlineStyle, 
    toggleBlockType,
    toggleTextAlign,
    toggleFontFamily,
    toggleFontSize,
    toggleColor,
    setCustomFontSize,
    undo,
    redo,
    addToChat,
    autocompleteMode,
    setAutocompleteMode
  } = context;
  
  const currentInlineStyle = editorState.getCurrentInlineStyle();
  const selection = editorState.getSelection();
  const blockType = editorState
    .getCurrentContent()
    .getBlockForKey(selection.getStartKey())
    .getType();

  const currentStyle = editorState
    .getCurrentContent()
    .getBlockForKey(selection.getStartKey())
    .getData();

  const currentAlignment = currentStyle.get('textAlign') || 'left';
  const currentFont = currentStyle.get('fontFamily') || 'Arial';
  const currentSize = currentStyle.get('fontSize') || 'normal';

  const [zoom, setZoom] = useState(1);
  const [customColor, setCustomColor] = useState('#000000');
  const [fontSize, setFontSize] = useState(16);
  
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'edit' | 'read' | 'focus'>('edit');
  const [wordCount, setWordCount] = useState({ words: 0, chars: 0 });
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  
  const [buttonPosition, setButtonPosition] = useState<{ top: number; left: number } | null>(null);
  const editorRef = useRef<Editor>(null);

  const updateButtonPosition = useCallback(() => {
    const selection = window.getSelection();
    const editorElement = editorRef.current?.editor;
    
    // Show button as soon as text selection starts
    if (!selection || !editorElement || !selection.toString()) {
      setButtonPosition(null);
      return;
    }

    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    const editorRect = editorElement.getBoundingClientRect();

    setButtonPosition({
      top: rect.bottom - editorRect.top + 8,
      left: rect.left + (rect.width / 2) - editorRect.left
    });
  }, []);

  const handleChange = useCallback((newState: EditorState) => {
    setEditorState(newState);
    updateButtonPosition();
  }, [setEditorState, updateButtonPosition]);

  const handleColorChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const color = e.target.value;
    setCustomColor(color);
    toggleColor(color);
  };

  const handleFontSizeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const size = parseInt(e.target.value);
    if (!isNaN(size) && size > 0) {
      setFontSize(size);
      // Remove any existing font size styles
      const currentStyles = editorState.getCurrentInlineStyle();
      let newState = editorState;
      
      currentStyles.forEach(s => {
        if (s && s.startsWith('FONTSIZE-')) {
          newState = RichUtils.toggleInlineStyle(newState, s.toString());
        }
      });
      
      // Apply the new font size style
      newState = RichUtils.toggleInlineStyle(newState, `FONTSIZE-${size}`);
      setEditorState(newState);
    }
  };

  const handleDropdownClick = (dropdownName: string) => {
    setOpenDropdown(openDropdown === dropdownName ? null : dropdownName);
  };

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (openDropdown && !(event.target as Element).closest('.toolbar-dropdown')) {
        setOpenDropdown(null);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [openDropdown]);

  const TEXT_COLORS = [
    { name: 'Black', value: '#000000' },
    { name: 'Dark Gray', value: '#666666' },
    { name: 'Red', value: '#e53935' },
    { name: 'Blue', value: '#1e88e5' },
    { name: 'Green', value: '#43a047' },
    { name: 'Purple', value: '#8e24aa' },
    { name: 'Orange', value: '#fb8c00' },
    { name: 'Brown', value: '#795548' },
    { name: 'Teal', value: '#009688' },
    { name: 'Navy', value: '#1a237e' }
  ] as const;

  const HIGHLIGHT_COLORS = [
    { name: 'Yellow', value: '#fff9c4' },
    { name: 'Green', value: '#c8e6c9' },
    { name: 'Blue', value: '#bbdefb' },
    { name: 'Pink', value: '#f8bbd0' },
    { name: 'Orange', value: '#ffe0b2' },
    { name: 'Purple', value: '#e1bee7' },
    { name: 'Gray', value: '#f5f5f5' },
    { name: 'Cyan', value: '#b2ebf2' },
    { name: 'Lime', value: '#f0f4c3' },
    { name: 'Peach', value: '#ffccbc' }
  ] as const;

  // Add type safety for colors
  type TextColor = typeof TEXT_COLORS[number]['value'];
  type HighlightColor = typeof HIGHLIGHT_COLORS[number]['value'];

  // Add performance optimizations for word count
  const calculateWordCount = (text: string): { words: number; chars: number } => {
    const trimmed = text.trim();
    return {
      words: trimmed ? trimmed.split(/\s+/).length : 0,
      chars: text.length
    };
  };

  // Add debounced word count calculation
  const useDebouncedWordCount = (content: string): { words: number; chars: number } => {
    const [wordCount, setWordCount] = useState({ words: 0, chars: 0 });
    
    useEffect(() => {
      const handler = debounce(() => {
        setWordCount(calculateWordCount(content));
      }, 250);
      
      handler();
      return () => handler.cancel();
    }, [content]);
    
    return wordCount;
  };

  // Add memoized selection handling
  const useSelectionState = (editorState: EditorState) => {
    return useMemo(() => {
      const selection = editorState.getSelection();
      const content = editorState.getCurrentContent();
      const block = content.getBlockForKey(selection.getStartKey());
      const currentStyle = block.getData();
      
      return {
        selection,
        currentInlineStyle: editorState.getCurrentInlineStyle(),
        blockType: block.getType(),
        currentAlignment: currentStyle.get('textAlign') || 'left',
        currentFont: currentStyle.get('fontFamily') || 'Arial',
        currentSize: currentStyle.get('fontSize') || 'normal'
      };
    }, [editorState]);
  };

  // Add error boundary for editor component
  class EditorErrorBoundary extends React.Component<
    { children: React.ReactNode },
    { hasError: boolean }
  > {
    constructor(props: { children: React.ReactNode }) {
      super(props);
      this.state = { hasError: false };
    }

    static getDerivedStateFromError(): { hasError: boolean } {
      return { hasError: true };
    }

    componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
      console.error('Editor Error:', error, errorInfo);
    }

    render(): React.ReactNode {
      if (this.state.hasError) {
        return (
          <div style={{ padding: '20px', textAlign: 'center' }}>
            <h3>Something went wrong with the editor.</h3>
            <button onClick={() => this.setState({ hasError: false })}>
              Try again
            </button>
          </div>
        );
      }

      return this.props.children;
    }
  }

  const handlePrint = () => {
    const contentState = editorState.getCurrentContent();
    const html = convertToHTML(contentState);

    // Create an invisible iframe for printing
    const iframe = document.createElement('iframe');
    iframe.style.display = 'none';
    document.body.appendChild(iframe);

    // Write the document to the iframe
    const iframeDoc = iframe.contentWindow?.document;
    if (!iframeDoc) {
      document.body.removeChild(iframe);
      return;
    }

    // Create a complete HTML document with print-specific styles
    const printDocument = `
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="utf-8">
          <title>Print Document</title>
          <style>
            /* Reset styles */
            * {
              margin: 0;
              padding: 0;
              box-sizing: border-box;
            }

            /* Base document styles */
            @page {
              size: A4;
              margin: 0;
            }

            /* Hide all default headers and footers */
            @page :first {
              margin: 0;
            }

            html, body {
              width: 100%;
              height: 100%;
              margin: 0;
              padding: 0;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
              background: white;
            }

            /* Content container */
            .print-content {
              width: 21cm;
              min-height: 29.7cm;
              padding: 2cm;
              margin: 0 auto;
              background: white;
              font-family: 'Times New Roman', Times, serif;
              font-size: 12pt;
              line-height: 1.5;
              position: relative;
            }

            /* Typography */
            h1 { font-size: 24pt; margin: 24pt 0 12pt; }
            h2 { font-size: 20pt; margin: 20pt 0 10pt; }
            h3 { font-size: 16pt; margin: 16pt 0 8pt; }
            p { margin: 12pt 0; }

            /* Lists */
            ul, ol {
              margin: 12pt 0;
              padding-left: 24pt;
            }

            li {
              margin: 6pt 0;
            }

            /* Block elements */
            blockquote {
              margin: 12pt 24pt;
              font-style: italic;
              border-left: 3pt solid #ccc;
              padding-left: 12pt;
            }

            pre {
              background: #f5f5f5;
              padding: 12pt;
              border-radius: 4pt;
              font-family: 'Courier New', Courier, monospace;
              white-space: pre-wrap;
              margin: 12pt 0;
            }

            /* Tables */
            table {
              border-collapse: collapse;
              width: 100%;
              margin: 12pt 0;
              page-break-inside: avoid;
            }

            th, td {
              border: 1pt solid #ccc;
              padding: 6pt;
            }

            /* Print-specific styles */
            @media print {
              /* Force background printing */
              * {
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
              }

              /* Hide browser elements */
              @page {
                size: A4;
                margin: 0;
              }

              /* Content positioning */
              .print-content {
                width: 100%;
                min-height: 100%;
                padding: 2cm;
                margin: 0;
                box-shadow: none;
              }

              /* Page breaks */
              h1, h2, h3, h4, table, figure {
                page-break-after: avoid;
                page-break-inside: avoid;
              }

              /* Remove any browser-added content */
              head, header, footer {
                display: none !important;
              }
            }
          </style>
        </head>
        <body>
          <div class="print-content">
            ${html}
          </div>
        </body>
      </html>
    `;

    // Write the document to the iframe
    iframeDoc.open();
    iframeDoc.write(printDocument);
    iframeDoc.close();

    // Wait for content to load then print
    iframe.onload = () => {
      try {
        iframe.contentWindow?.print();
      } finally {
        // Remove the iframe after printing (or if printing fails)
        setTimeout(() => {
          document.body.removeChild(iframe);
        }, 100);
      }
    };
  };

  const handleExport = (format: string) => {
    const content = editorState.getCurrentContent().getPlainText();
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `document.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAddToChat = useCallback((text: string) => {
    // Only pass the trimmed text if it exists and we have a handler
    const trimmedText = text.trim();
    if (addToChat && trimmedText) {
      addToChat(trimmedText);
    }
  }, [addToChat]);

  const handleMouseUp = useCallback(() => {
    // Clear button position when mouse is released
    setButtonPosition(null);
  }, []);

  return (
    <ToolbarContainer>
      <ToolbarCenter>
        <ToolbarGroup>
          <ToolbarButton onClick={undo} title="Undo (⌘Z)">↶</ToolbarButton>
          <ToolbarButton onClick={redo} title="Redo (⌘⇧Z)">↷</ToolbarButton>
          <ToolbarButton onClick={() => setShowVersionHistory(!showVersionHistory)} title="Version History">
            🕒
          </ToolbarButton>
        </ToolbarGroup>

        <ToolbarGroup>
          <AutocompleteSelect
            value={autocompleteMode}
            onChange={(e) => setAutocompleteMode(e.target.value as AutocompleteMode)}
            title="Autocomplete Style"
          >
            <option value="sentence">Complete Sentences</option>
            <option value="medium">Medium Style</option>
            <option value="shakespeare">Shakespeare Mode</option>
          </AutocompleteSelect>
        </ToolbarGroup>

        <ToolbarGroup>
          <ToolbarSelect 
            value={currentFont}
            onChange={(e) => toggleFontFamily(e.target.value)}
          >
            <option value="Arial">Arial</option>
            <option value="Times">Times New Roman</option>
            <option value="Georgia">Georgia</option>
            <option value="Courier">Courier New</option>
            <option value="Helvetica">Helvetica</option>
            <option value="Verdana">Verdana</option>
            <option value="Tahoma">Tahoma</option>
          </ToolbarSelect>
          
          <ToolbarInput
            type="number"
            min="8"
            max="72"
            value={fontSize}
            onChange={handleFontSizeChange}
            title="Font Size"
          />
        </ToolbarGroup>

        <ToolbarGroup>
          <ToolbarButton
            className={currentInlineStyle.has('BOLD') ? 'active' : ''}
            onClick={() => toggleInlineStyle('BOLD')}
            title="Bold (⌘B)"
          >
            B
          </ToolbarButton>
          <ToolbarButton
            className={currentInlineStyle.has('ITALIC') ? 'active' : ''}
            onClick={() => toggleInlineStyle('ITALIC')}
            title="Italic (⌘I)"
          >
            I
          </ToolbarButton>
          <ToolbarButton
            className={currentInlineStyle.has('UNDERLINE') ? 'active' : ''}
            onClick={() => toggleInlineStyle('UNDERLINE')}
            title="Underline (⌘U)"
          >
            U
          </ToolbarButton>
          <ToolbarButton
            className={currentInlineStyle.has('STRIKETHROUGH') ? 'active' : ''}
            onClick={() => toggleInlineStyle('STRIKETHROUGH')}
            title="Strikethrough"
          >
            S
          </ToolbarButton>
        </ToolbarGroup>

        <ToolbarGroup>
          <ToolbarDropdown className="toolbar-dropdown">
            <ToolbarButton
              onClick={() => handleDropdownClick('text-color')}
              title="Text Color"
            >
              A▾
            </ToolbarButton>
            <ColorPickerDropdown isOpen={openDropdown === 'text-color'}>
              <ColorSection>
                <ColorSectionTitle>Text Colors</ColorSectionTitle>
                <ColorGrid>
                  {TEXT_COLORS.map(color => (
                    <ColorButton
                      key={color.value}
                      color={color.value}
                      isText
                      onClick={() => toggleColor(color.value)}
                      title={color.name}
                    />
                  ))}
                </ColorGrid>
              </ColorSection>
              <CustomColorSection>
                <ColorSectionTitle>Custom Color</ColorSectionTitle>
                <ToolbarInput
                  type="color"
                  value={customColor}
                  onChange={handleColorChange}
                  title="Custom Color"
                  style={{ width: '100%' }}
                />
              </CustomColorSection>
            </ColorPickerDropdown>
          </ToolbarDropdown>

          <ToolbarDropdown className="toolbar-dropdown">
            <ToolbarButton
              onClick={() => handleDropdownClick('highlight')}
              title="Highlight Color"
            >
              ⬚▾
            </ToolbarButton>
            <ColorPickerDropdown isOpen={openDropdown === 'highlight'}>
              <ColorSection>
                <ColorSectionTitle>Highlight Colors</ColorSectionTitle>
                <ColorGrid>
                  {HIGHLIGHT_COLORS.map(color => (
                    <ColorButton
                      key={color.value}
                      color={color.value}
                      onClick={() => toggleInlineStyle(`HIGHLIGHT-${color.name.toUpperCase()}`)}
                      title={color.name}
                    />
                  ))}
                </ColorGrid>
              </ColorSection>
            </ColorPickerDropdown>
          </ToolbarDropdown>
        </ToolbarGroup>

        <ToolbarGroup>
          <ToolbarButton
            className={currentAlignment === 'left' ? 'active' : ''}
            onClick={() => toggleTextAlign('left')}
            title="Align Left"
          >
            ←
          </ToolbarButton>
          <ToolbarButton
            className={currentAlignment === 'center' ? 'active' : ''}
            onClick={() => toggleTextAlign('center')}
            title="Align Center"
          >
            ↔
          </ToolbarButton>
          <ToolbarButton
            className={currentAlignment === 'right' ? 'active' : ''}
            onClick={() => toggleTextAlign('right')}
            title="Align Right"
          >
            →
          </ToolbarButton>
          <ToolbarButton
            className={currentAlignment === 'justify' ? 'active' : ''}
            onClick={() => toggleTextAlign('justify')}
            title="Justify"
          >
            ⇔
          </ToolbarButton>
        </ToolbarGroup>

        <ToolbarGroup>
          <ToolbarButton
            className={blockType === 'unordered-list-item' ? 'active' : ''}
            onClick={() => toggleBlockType('unordered-list-item')}
            title="Bullet List"
          >
            •
          </ToolbarButton>
          <ToolbarButton
            className={blockType === 'ordered-list-item' ? 'active' : ''}
            onClick={() => toggleBlockType('ordered-list-item')}
            title="Numbered List"
          >
            1.
          </ToolbarButton>
          <ToolbarButton
            onClick={() => console.log('Decrease indent')}
            title="Decrease Indent"
          >
            ←|
          </ToolbarButton>
          <ToolbarButton
            onClick={() => console.log('Increase indent')}
            title="Increase Indent"
          >
            |→
          </ToolbarButton>
        </ToolbarGroup>

        <ToolbarGroup>
          <ToolbarDropdown className="toolbar-dropdown">
            <ToolbarButton
              onClick={() => handleDropdownClick('insert')}
              title="Insert"
            >
              +▾
            </ToolbarButton>
            <DropdownMenu isOpen={openDropdown === 'insert'}>
              <DropdownItem onClick={() => console.log('Insert Table')}>
                ⊞ Table
              </DropdownItem>
              <DropdownItem onClick={() => console.log('Insert Image')}>
                🖼 Image
              </DropdownItem>
              <DropdownItem onClick={() => console.log('Insert Link')}>
                🔗 Link
              </DropdownItem>
              <DropdownItem onClick={() => console.log('Insert Page Break')}>
                ⊟ Page Break
              </DropdownItem>
              <DropdownItem onClick={() => console.log('Insert Special Character')}>
                Ω Special Character
              </DropdownItem>
              <DropdownItem onClick={() => console.log('Insert Date')}>
                📅 Date
              </DropdownItem>
              <DropdownItem onClick={() => console.log('Insert Time')}>
                🕒 Time
              </DropdownItem>
            </DropdownMenu>
          </ToolbarDropdown>
        </ToolbarGroup>

        <ToolbarGroup>
          <ToolbarDropdown className="toolbar-dropdown">
            <ToolbarButton
              onClick={() => handleDropdownClick('format')}
              title="Advanced Format"
            >
              ¶▾
            </ToolbarButton>
            <DropdownMenu isOpen={openDropdown === 'format'}>
              <DropdownItem
                className={blockType === 'header-one' ? 'active' : ''}
                onClick={() => toggleBlockType('header-one')}
              >
                H1 Heading
              </DropdownItem>
              <DropdownItem
                className={blockType === 'header-two' ? 'active' : ''}
                onClick={() => toggleBlockType('header-two')}
              >
                H2 Heading
              </DropdownItem>
              <DropdownItem
                className={blockType === 'header-three' ? 'active' : ''}
                onClick={() => toggleBlockType('header-three')}
              >
                H3 Heading
              </DropdownItem>
              <DropdownItem
                className={blockType === 'blockquote' ? 'active' : ''}
                onClick={() => toggleBlockType('blockquote')}
              >
                " Quote
              </DropdownItem>
              <DropdownItem
                className={blockType === 'code-block' ? 'active' : ''}
                onClick={() => toggleBlockType('code-block')}
              >
                {'</>'} Code Block
              </DropdownItem>
              <DropdownItem
                className={currentInlineStyle.has('SUBSCRIPT') ? 'active' : ''}
                onClick={() => toggleInlineStyle('SUBSCRIPT')}
              >
                X₂ Subscript
              </DropdownItem>
              <DropdownItem
                className={currentInlineStyle.has('SUPERSCRIPT') ? 'active' : ''}
                onClick={() => toggleInlineStyle('SUPERSCRIPT')}
              >
                X² Superscript
              </DropdownItem>
            </DropdownMenu>
          </ToolbarDropdown>
        </ToolbarGroup>

        <ToolbarGroup>
          <ToolbarButton
            onClick={() => console.log('Find/Replace')}
            title="Find/Replace (⌘F)"
          >
            🔍
          </ToolbarButton>
          <ToolbarButton
            onClick={() => console.log('Spell Check')}
            title="Spell Check"
          >
            ✓
          </ToolbarButton>
        </ToolbarGroup>

        <ToolbarGroup>
          <ToolbarButton
            onClick={() => {
              const selection = editorState.getSelection();
              if (!selection.isCollapsed() && addToChat) {
                const content = editorState.getCurrentContent();
                const block = content.getBlockForKey(selection.getStartKey());
                const text = block.getText().slice(selection.getStartOffset(), selection.getEndOffset()).trim();
                addToChat(text);
                // Clear the selection
                const newSelection = selection.merge({
                  anchorOffset: selection.getEndOffset(),
                  focusOffset: selection.getEndOffset(),
                });
                setEditorState(EditorState.forceSelection(editorState, newSelection));
              }
            }}
            title="Add selected text to chat"
          >
            💬
          </ToolbarButton>
        </ToolbarGroup>
      </ToolbarCenter>

      <ToolbarRight>
        {/* Word count */}
        <CountBadge title="Word and character count">
          <span>{wordCount.words} words</span>
          <span>•</span>
          <span>{wordCount.chars} chars</span>
        </CountBadge>

        {/* View modes */}
        <ToolbarGroup>
          <ViewModeButton
            active={viewMode === 'edit'}
            onClick={() => setViewMode('edit')}
            title="Edit Mode"
          >
            ✎
          </ViewModeButton>
          <ViewModeButton
            active={viewMode === 'read'}
            onClick={() => setViewMode('read')}
            title="Read Mode"
          >
            👁
          </ViewModeButton>
          <ViewModeButton
            active={viewMode === 'focus'}
            onClick={() => setViewMode('focus')}
            title="Focus Mode"
          >
            ⚡
          </ViewModeButton>
        </ToolbarGroup>

        {/* Export and print */}
        <ToolbarGroup>
          <ToolbarDropdown className="toolbar-dropdown">
            <ToolbarButton
              onClick={() => handleDropdownClick('export')}
              title="Export"
            >
              ↓
            </ToolbarButton>
            <DropdownMenu isOpen={openDropdown === 'export'}>
              <DropdownItem onClick={() => handleExport('txt')}>
                📄 Plain Text (.txt)
              </DropdownItem>
              <DropdownItem onClick={() => handleExport('md')}>
                📝 Markdown (.md)
              </DropdownItem>
              <DropdownItem onClick={() => handleExport('html')}>
                🌐 HTML (.html)
              </DropdownItem>
              <DropdownItem onClick={() => handleExport('pdf')}>
                📑 PDF (.pdf)
              </DropdownItem>
            </DropdownMenu>
          </ToolbarDropdown>
          <ToolbarButton onClick={handlePrint} title="Print (⌘P)">
            🖨
          </ToolbarButton>
        </ToolbarGroup>
      </ToolbarRight>
    </ToolbarContainer>
  );
};

// Add OpenAI error types
type OpenAIError = {
  message: string;
  type: 'api_error' | 'rate_limit' | 'invalid_request' | 'context_length' | 'unknown';
};

// Add retry logic and error handling for OpenAI
const useOpenAI = (apiKey: string | undefined) => {
  const openaiRef = useRef<OpenAI>();
  const [error, setError] = useState<OpenAIError | null>(null);
  const retryTimeoutRef = useRef<NodeJS.Timeout>();

  useEffect(() => {
    if (!apiKey) {
      setError({
        message: 'OpenAI API key not found',
        type: 'invalid_request'
      });
      return;
    }

    try {
      openaiRef.current = new OpenAI({
        apiKey,
        dangerouslyAllowBrowser: true
      });
      setError(null);
    } catch (err) {
      setError({
        message: err instanceof Error ? err.message : 'Failed to initialize OpenAI',
        type: 'unknown'
      });
    }

    return () => {
      if (retryTimeoutRef.current) {
        clearTimeout(retryTimeoutRef.current);
      }
    };
  }, [apiKey]);

  // Add helper function to find the last complete sentence
  const findLastCompleteSentence = (text: string): { text: string; isComplete: boolean } => {
    // Common sentence endings
    const sentenceEndings = ['.', '!', '?'];
    const ellipsis = '...';
    
    // Remove trailing whitespace
    text = text.trimEnd();
    
    // Handle ellipsis case
    if (text.endsWith(ellipsis)) {
      return { text, isComplete: true };
    }
    
    // Find the last occurrence of each sentence ending
    const lastIndexes = sentenceEndings.map(ending => ({
      ending,
      index: text.lastIndexOf(ending)
    }));
    
    // Get the last sentence ending that appears in the text
    const lastSentenceEnd = lastIndexes
      .filter(({ index }) => index !== -1)
      .sort((a, b) => b.index - a.index)[0];
    
    if (!lastSentenceEnd) {
      // No sentence endings found
      return { text, isComplete: false };
    }
    
    // Get the text up to and including the last sentence ending
    const trimmedText = text.slice(0, lastSentenceEnd.index + 1);
    
    // Check if what we're cutting off is just whitespace or closing punctuation
    const remainingText = text.slice(lastSentenceEnd.index + 1);
    const isJustWhitespaceOrPunctuation = /^[\s.,;:)\]}"']*$/.test(remainingText);
    
    if (isJustWhitespaceOrPunctuation) {
      // If we're only cutting off whitespace/punctuation, keep the original text
      return { text, isComplete: true };
    }
    
    return { text: trimmedText, isComplete: true };
  };

  // Update getCompletion to use sentence-aware processing
  const getCompletion = useCallback(async (
    text: string,
    options: { 
      maxRetries?: number;
      retryDelay?: number;
      maxTokens?: number;
      mode?: AutocompleteMode;
    } = {}
  ) => {
    const { maxRetries = 3, retryDelay = 1000, maxTokens = 100, mode = 'sentence' } = options;
    let retries = 0;

    const attempt = async (): Promise<string> => {
      try {
        if (!openaiRef.current) {
          throw new Error('OpenAI client not initialized');
        }

        let systemPrompt;
        let temperature;
        let tokens;

        switch (mode) {
          case 'shakespeare':
            systemPrompt = "You autocomplete documents. You receive context showing what's been written. Continue the SAME document with multiple paragraphs that directly follow from and expand on the existing content. Stay on topic - don't start new unrelated stories. Write extensively but always as a natural continuation of what the user wrote. Output ONLY the continuation text.";
            temperature = 0.7;
            tokens = 600;
            break;
          case 'sentence':
            systemPrompt = "You autocomplete documents. You receive: [Earlier in document:], [Previous paragraph:], and [Current paragraph to continue:]. Complete the current sentence only. If [Start new paragraph here], write just one sentence that follows from the previous paragraph. Output ONLY the new text.";
            temperature = 0.7;
            tokens = maxTokens;
            break;
          case 'medium':
            systemPrompt = "You autocomplete documents. You receive: [Earlier in document:], [Previous paragraph:], and [Current paragraph to continue:]. Continue naturally with a few sentences or a short paragraph based on context. Output ONLY the new text.";
            temperature = 0.6;
            tokens = 200;
            break;
        }

        const completion = await openaiRef.current.chat.completions.create({
          model: "gpt-4o-mini",
          messages: [
            {
              role: "system",
              content: systemPrompt
            },
            {
              role: "user",
              content: `${text}`
            }
          ],
          max_tokens: tokens,
          temperature: temperature,
          stream: false
        });

        setError(null);
        let completionText = completion.choices[0]?.message?.content || "";
        
        // Strip quotes if the AI wrapped the response in quotes
        completionText = completionText.replace(/^["']|["']$/g, '').trim();
        
        // Strip repeated input from the beginning of the completion
        const trimmedInput = text.trim().toLowerCase();
        let trimmedCompletion = completionText.trim();
        
        // Check if completion starts with the input text (case insensitive)
        if (trimmedCompletion.toLowerCase().startsWith(trimmedInput)) {
          trimmedCompletion = trimmedCompletion.slice(trimmedInput.length).trim();
        }
        
        // Check for partial overlap - the AI might repeat the last few words
        const inputWords = text.trim().split(/\s+/);
        for (let i = Math.min(inputWords.length, 5); i >= 1; i--) {
          const lastNWords = inputWords.slice(-i).join(' ').toLowerCase();
          if (trimmedCompletion.toLowerCase().startsWith(lastNWords)) {
            trimmedCompletion = trimmedCompletion.slice(lastNWords.length).trim();
            break;
          }
        }
        
        completionText = trimmedCompletion;
        
        // Only process for complete sentences in sentence mode
        if (mode === 'sentence') {
          const { text: processedText, isComplete } = findLastCompleteSentence(completionText);
          
          if (!isComplete && maxTokens < 150) {
            return attempt();
          }
          
          return processedText;
        }
        
        return completionText;

      } catch (err) {
        const isRateLimit = err instanceof Error && 
          err.message.toLowerCase().includes('rate limit');
        
        if (isRateLimit && retries < maxRetries) {
          retries++;
          await new Promise(resolve => {
            retryTimeoutRef.current = setTimeout(resolve, retryDelay * retries);
          });
          return attempt();
        }

        const errorMessage = err instanceof Error ? err.message : 'Unknown error';
        setError({
          message: errorMessage,
          type: isRateLimit ? 'rate_limit' : 
                errorMessage.includes('context length') ? 'context_length' :
                errorMessage.includes('invalid') ? 'invalid_request' :
                'api_error'
        });
        
        throw err;
      }
    };

    return attempt();
  }, []);

  return { openai: openaiRef.current, getCompletion, error };
};

// Add memory-optimized suggestion handling
const useSuggestionState = () => {
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const suggestionRef = useRef<Suggestion | null>(null);
  
  const updateSuggestion = useCallback((newSuggestion: Suggestion | null) => {
    suggestionRef.current = newSuggestion;
    setSuggestion(newSuggestion);
  }, []);

  const clearSuggestion = useCallback(() => {
    suggestionRef.current = null;
    setSuggestion(null);
  }, []);

  return {
    suggestion,
    suggestionRef,
    updateSuggestion,
    clearSuggestion
  };
};

// Update Content component to use optimized hooks
const Content: React.FC = () => {
  const context = useContext(EditorContext);
  if (!context) throw new Error('Content must be used within EditorProvider');
  
  const { editorState, setEditorState, handleBeforeInput, addToChat, autocompleteMode } = context;
  const editorRef = useRef<Editor>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [buttonPosition, setButtonPosition] = useState<{ top: number; left: number } | null>(null);
  const [selectedText, setSelectedText] = useState('');
  
  const { openai, getCompletion, error } = useOpenAI(process.env.REACT_APP_OPENAI_API_KEY);
  const { suggestion, updateSuggestion, clearSuggestion } = useSuggestionState();
  const [isRequesting, setIsRequesting] = useState(false);

  // Improved selection handling with memoization
  const handleSelectionChange = useCallback(() => {
    const selection = editorState.getSelection();
    if (selection.isCollapsed() || !containerRef.current) {
      setButtonPosition(null);
      setSelectedText('');
      return;
    }

    const content = editorState.getCurrentContent();
    const block = content.getBlockForKey(selection.getStartKey());
    const text = block.getText().slice(selection.getStartOffset(), selection.getEndOffset()).trim();

    if (!text) {
      setButtonPosition(null);
      setSelectedText('');
      return;
    }

    // Get selection coordinates using Draft.js utility
    const selectionRect = getVisibleSelectionRect(window);
    if (selectionRect && containerRef.current) {
      const containerRect = containerRef.current.getBoundingClientRect();
      setButtonPosition({
        top: selectionRect.bottom - containerRect.top + 8,
        left: selectionRect.left + (selectionRect.width / 2) - containerRect.left
      });
      setSelectedText(text);
    }
  }, [editorState]);

  // Improved floating button click handler with error handling
  const handleFloatingButtonClick = useCallback(() => {
    if (!selectedText || !addToChat) return;

    try {
      addToChat(selectedText);
      
      // Clear selection using Draft.js
      const selection = editorState.getSelection();
      const newSelection = selection.merge({
        anchorOffset: selection.getEndOffset(),
        focusOffset: selection.getEndOffset(),
      });
      setEditorState(EditorState.forceSelection(editorState, newSelection));
      
      // Reset button state
      setButtonPosition(null);
      setSelectedText('');
    } catch (err) {
      console.error('Error handling floating button click:', err);
    }
  }, [selectedText, addToChat, editorState, setEditorState]);

  // State for rewrite menu
  const [isRewriting, setIsRewriting] = useState(false);
  const [rewriteMenuOpen, setRewriteMenuOpen] = useState(false);
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [customPrompt, setCustomPrompt] = useState('');
  const customInputRef = useRef<HTMLInputElement>(null);

  // Focus custom input when it appears
  useEffect(() => {
    if (showCustomInput && customInputRef.current) {
      customInputRef.current.focus();
    }
  }, [showCustomInput]);

  // Reset rewrite menu when selection changes
  useEffect(() => {
    if (!selectedText) {
      setRewriteMenuOpen(false);
      setShowCustomInput(false);
      setCustomPrompt('');
    }
  }, [selectedText]);

  // Rewrite with specific prompt
  const performRewrite = useCallback(async (prompt: string) => {
    if (!selectedText || !openai) return;

    try {
      setIsRewriting(true);
      
      const completion = await openai.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          {
            role: "system",
            content: prompt
          },
          {
            role: "user",
            content: selectedText
          }
        ],
        max_completion_tokens: 500,
        temperature: 0.7
      });

      const rewrittenText = completion.choices[0]?.message?.content?.trim();
      
      if (rewrittenText) {
        // Replace the selected text with the rewritten text
        const selection = editorState.getSelection();
        const content = editorState.getCurrentContent();
        
        const newContent = Modifier.replaceText(
          content,
          selection,
          rewrittenText
        );

        const newState = EditorState.push(
          editorState,
          newContent,
          'insert-characters'
        );

        // Move cursor to end of inserted text
        const newSelection = newState.getSelection().merge({
          anchorOffset: selection.getStartOffset() + rewrittenText.length,
          focusOffset: selection.getStartOffset() + rewrittenText.length,
        });
        
        setEditorState(EditorState.forceSelection(newState, newSelection));
      }
      
      // Reset all state
      setButtonPosition(null);
      setSelectedText('');
      setRewriteMenuOpen(false);
      setShowCustomInput(false);
      setCustomPrompt('');
    } catch (err) {
      console.error('Error rewriting text:', err);
    } finally {
      setIsRewriting(false);
    }
  }, [selectedText, openai, editorState, setEditorState]);

  // Handle rewrite button click - expands into menu
  const handleRewriteClick = useCallback(() => {
    setRewriteMenuOpen(true);
  }, []);

  // Handle improve flow click
  const handleImproveFlow = useCallback(() => {
    performRewrite("You are a writing assistant. Rewrite the given text to improve its flow and readability. Make it smoother and more natural while preserving the original meaning. Output ONLY the rewritten text, nothing else.");
  }, [performRewrite]);

  // Handle more formal click
  const handleMoreFormal = useCallback(() => {
    performRewrite("You are a writing assistant. Rewrite the given text to be more formal and professional. Use proper language and tone suitable for business or academic contexts while preserving the original meaning. Output ONLY the rewritten text, nothing else.");
  }, [performRewrite]);

  // Handle custom prompt submit
  const handleCustomSubmit = useCallback(() => {
    if (!customPrompt.trim()) return;
    performRewrite(`You are a writing assistant. ${customPrompt.trim()}. Apply this to the given text while preserving the core meaning. Output ONLY the rewritten text, nothing else.`);
  }, [customPrompt, performRewrite]);

  // Handle custom input key press
  const handleCustomKeyPress = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleCustomSubmit();
    } else if (e.key === 'Escape') {
      setShowCustomInput(false);
      setCustomPrompt('');
    }
  }, [handleCustomSubmit]);

  // Improved editor change handler with debouncing
  const handleEditorChange = useCallback((newState: EditorState) => {
    const selection = newState.getSelection();
    const content = newState.getCurrentContent();
    const block = content.getBlockForKey(selection.getStartKey());
    const text = block.getText();
    const cursorPosition = selection.getStartOffset();
    const isAtEndOfBlock = cursorPosition === text.length;
    // isLastBlock removed - autocomplete now works anywhere in document

    // Check if we've moved to a new block (e.g., by hitting enter)
    const oldSelection = editorState.getSelection();
    const hasBlockChanged = selection.getStartKey() !== oldSelection.getStartKey();

    // Clear suggestion if cursor moved or content changed
    if (!isAtEndOfBlock || hasBlockChanged) {
      clearSuggestion();
    }
    
    // Don't return early - continue to check if we should request a new suggestion

    if (suggestion && text.slice(suggestion.startOffset) !== suggestion.text.slice(0, text.length - suggestion.startOffset)) {
      clearSuggestion();
    }

    // Debounced suggestion request
    const requestSuggestion = async () => {
      // Get FULL document context - all paragraphs
      const allBlocks = content.getBlocksAsArray();
      const currentBlockIndex = allBlocks.findIndex(b => b.getKey() === block.getKey());
      
      // Build context - separate earlier content from the most recent paragraph
      let earlierContext = '';
      let previousParagraph = '';
      
      for (let i = 0; i < currentBlockIndex; i++) {
        const blockText = allBlocks[i].getText().trim();
        if (blockText) {
          // Keep track of the last non-empty paragraph
          if (previousParagraph) {
            earlierContext += previousParagraph + '\n\n';
          }
          previousParagraph = blockText;
        }
      }
      
      // Current line text
      const currentText = text.trim();
      
      // If current line is empty but we have context, still allow suggestion
      const hasContext = previousParagraph.length > 0 || earlierContext.length > 0;
      const hasCurrentText = currentText.length >= 2;
      
      if (isRequesting || !isAtEndOfBlock || (!hasCurrentText && !hasContext)) {
        return;
      }
      
      try {
        setIsRequesting(true);
        
        // Build structured context for the AI
        let textToComplete = '';
        
        // Add earlier document context if exists
        if (earlierContext) {
          textToComplete = '[Earlier in document:]\n' + earlierContext + '\n';
        }
        
        // Add the most recent completed paragraph with clear label
        if (previousParagraph) {
          textToComplete += '[Previous paragraph:]\n' + previousParagraph + '\n\n';
        }
        
        // Add current paragraph context
        if (currentText) {
          textToComplete += '[Current paragraph to continue:]\n' + currentText;
        } else if (hasContext) {
          textToComplete += '[Start new paragraph here - continue from previous paragraph]';
        }
        
        const completionText = await getCompletion(textToComplete, { mode: autocompleteMode });
        
        const hasSpaceBeforeCursor = text.charAt(cursorPosition - 1) === ' ';
        const processedSuggestion = hasSpaceBeforeCursor ? 
          completionText.replace(/^\s+/, '') : 
          (completionText.startsWith(' ') ? completionText : ' ' + completionText);
        
        if (processedSuggestion) {
          updateSuggestion({
            text: processedSuggestion,
            startOffset: cursorPosition,
            endOffset: cursorPosition + processedSuggestion.length
          });
        }
      } catch (err) {
        console.error('Error getting completion:', err);
        clearSuggestion();
      } finally {
        setIsRequesting(false);
      }
    };

    // Trigger suggestion - allow empty lines if document has context
    const allBlocks = content.getBlocksAsArray();
    const currentBlockIndex = allBlocks.findIndex(b => b.getKey() === block.getKey());
    const hasDocContext = allBlocks.some((b, i) => i < currentBlockIndex && b.getText().trim());
    
    const shouldRequest = isAtEndOfBlock && 
      (text.trim().length >= 2 || (text.trim().length === 0 && hasDocContext)) &&
      (!suggestion || text.length <= suggestion.startOffset);
    
    if (shouldRequest) {
      // Faster debounce for better responsiveness
      debounce(requestSuggestion, 200)();
    }

    setEditorState(newState);
    handleSelectionChange();
  }, [editorState, suggestion, isRequesting, getCompletion, clearSuggestion, updateSuggestion, handleSelectionChange, autocompleteMode]);

  // Improved key command handler with error boundary
  const handleEditorKeyCommand = useCallback((command: string, state: EditorState) => {
    if (command === 'tab' && suggestion) {
      try {
        // Accept the suggestion
        const content = state.getCurrentContent();
        const selection = state.getSelection();
        const block = content.getBlockForKey(selection.getStartKey());
        const text = block.getText();
        const cursorPosition = selection.getStartOffset();

        // Check if there's already a space before the cursor
        const hasSpaceBeforeCursor = text.charAt(cursorPosition - 1) === ' ';
        
        // Process the suggestion text based on existing spaces
        const processedSuggestion = hasSpaceBeforeCursor ? 
          suggestion.text.replace(/^\s+/, '') : // Remove leading spaces if there's already a space
          (suggestion.text.startsWith(' ') ? suggestion.text : ' ' + suggestion.text); // Add space if needed
        
        const newContent = Modifier.insertText(
          content,
          selection,
          processedSuggestion
        );

        const newState = EditorState.push(
          state,
          newContent,
          'insert-characters'
        );

        setEditorState(newState);
        clearSuggestion();
        return 'handled';
      } catch (err) {
        console.error('Error handling tab completion:', err);
        clearSuggestion();
        return 'not-handled';
      }
    }

    return 'not-handled';
  }, [suggestion, setEditorState, clearSuggestion]);

  // Improved key binding function with error handling
  const keyBindingFn = useCallback((e: React.KeyboardEvent): string | null => {
    try {
      if (e.key === 'Tab') {
        e.preventDefault();
        return 'tab';
      }
      return getDefaultKeyBinding(e);
    } catch (err) {
      console.error('Error in key binding:', err);
      return null;
    }
  }, []);

  // Add effect to listen for selection changes
  useEffect(() => {
    handleSelectionChange();
  }, [handleSelectionChange]);

  return (
    <EditorContainer zoom={1}>
      {error && (
        <div style={{ 
          position: 'absolute', 
          top: 0, 
          right: 0,
          padding: '8px',
          background: '#ffebee',
          color: '#c62828',
          borderRadius: '0 0 0 4px',
          fontSize: '12px',
          zIndex: 1000
        }}>
          {error.message}
        </div>
      )}
      <div 
        ref={containerRef}
        style={{ 
          position: 'relative',
          minHeight: 'inherit',
          height: '100%',
          cursor: 'text',
          display: 'flex',
          flexDirection: 'column'
        }}
        onClick={handleSelectionChange}
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
      >
        <Editor
          ref={editorRef}
          editorState={editorState}
          onChange={handleEditorChange}
          handleKeyCommand={handleEditorKeyCommand}
          keyBindingFn={keyBindingFn}
          placeholder="Start typing..."
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
        />
        {buttonPosition && selectedText && (
          <FloatingButtonContainer
            className="visible"
            style={{
              top: buttonPosition.top,
              left: buttonPosition.left
            }}
          >
            {!rewriteMenuOpen ? (
              // Initial state: Add to chat + Rewrite buttons
              <>
                {addToChat && (
                  <FloatingButton onClick={handleFloatingButtonClick}>
                    Add to chat
                  </FloatingButton>
                )}
                <RewriteButton onClick={handleRewriteClick}>
                  Rewrite
                </RewriteButton>
              </>
            ) : showCustomInput ? (
              // Custom prompt input
              <CustomPromptContainer>
                <BackButton onClick={() => setShowCustomInput(false)} title="Back">
                  ←
                </BackButton>
                <CustomPromptInput
                  ref={customInputRef}
                  type="text"
                  placeholder="Enter custom instruction..."
                  value={customPrompt}
                  onChange={(e) => setCustomPrompt(e.target.value)}
                  onKeyDown={handleCustomKeyPress}
                  disabled={isRewriting}
                />
                <CustomPromptSubmit 
                  onClick={handleCustomSubmit}
                  disabled={isRewriting || !customPrompt.trim()}
                >
                  {isRewriting ? '...' : 'Go'}
                </CustomPromptSubmit>
              </CustomPromptContainer>
            ) : (
              // Rewrite menu: three options
              <RewriteMenuContainer>
                <BackButton onClick={() => setRewriteMenuOpen(false)} title="Back">
                  ←
                </BackButton>
                <RewriteOptionButton 
                  variant="flow" 
                  onClick={handleImproveFlow}
                  disabled={isRewriting}
                >
                  {isRewriting ? '...' : 'Improve flow'}
                </RewriteOptionButton>
                <RewriteOptionButton 
                  variant="formal" 
                  onClick={handleMoreFormal}
                  disabled={isRewriting}
                >
                  {isRewriting ? '...' : 'More formal'}
                </RewriteOptionButton>
                <RewriteOptionButton 
                  variant="custom" 
                  onClick={() => setShowCustomInput(true)}
                  disabled={isRewriting}
                >
                  Custom
                </RewriteOptionButton>
              </RewriteMenuContainer>
            )}
          </FloatingButtonContainer>
        )}
        {suggestion && (
          <div
            className="DraftEditor-root"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              pointerEvents: 'none'
            }}
          >
            <div className="DraftEditor-editorContainer">
              <div className="public-DraftEditor-content" style={{ minHeight: 'inherit', height: '100%' }}>
                <div 
                  style={{ 
                    position: 'relative',
                    whiteSpace: 'pre-wrap',
                    wordWrap: 'break-word',
                    wordBreak: 'break-word',
                    width: '100%'
                  }}
                >
                  {(() => {
                    const blocks: JSX.Element[] = [];
                    const blockMap = editorState.getCurrentContent().getBlockMap();
                    const currentKey = editorState.getSelection().getStartKey();
                    
                    // Get actual Draft.js blocks to copy their page break margins
                    const actualBlocks = containerRef.current?.querySelectorAll('[data-block="true"]');
                    const blockMargins: Map<number, string> = new Map();
                    actualBlocks?.forEach((block, index) => {
                      const margin = (block as HTMLElement).style.marginBottom;
                      if (margin) {
                        blockMargins.set(index, margin);
                      }
                    });
                    
                    let blockIndex = 0;
                    blockMap.forEach((block, key) => {
                      if (!block || !key) return;
                      
                      const isCurrentBlock = key === currentKey;
                      const blockText = block.getText();
                      const currentIndex = blockIndex++;
                      
                      // Get the page break margin from the actual block (if any)
                      const pageBreakMargin = blockMargins.get(currentIndex) || '';
                      
                      // For the current block, show hidden text + inline suggestion
                      // For other blocks, just show the hidden text for spacing
                      blocks.push(
                        <div key={key} style={{ 
                          position: 'relative', 
                          minHeight: '1.5em',
                          whiteSpace: 'pre-wrap',
                          marginBottom: pageBreakMargin || undefined
                        }}>
                          {isCurrentBlock ? (
                            // Current block: hidden text followed immediately by suggestion (inline)
                            // Split suggestion by paragraphs/newlines for proper page flow
                            <>
                              <span style={{ visibility: 'hidden' }}>
                                {blockText}
                              </span>
                              {(() => {
                                // Split suggestion into paragraphs for page-aware rendering
                                const suggestionParts = suggestion.text.split(/\n\n|\n/);
                                if (suggestionParts.length <= 1) {
                                  // Single paragraph - render inline
                                  return <InlineSuggestion>{suggestion.text}</InlineSuggestion>;
                                }
                                // Multiple paragraphs - render each as block for page breaks
                                return suggestionParts.map((part, idx) => (
                                  <InlineSuggestion 
                                    key={idx} 
                                    style={{ 
                                      display: idx === 0 ? 'inline' : 'block',
                                      marginTop: idx > 0 ? '1em' : undefined
                                    }}
                                  >
                                    {part}
                                  </InlineSuggestion>
                                ));
                              })()}
                            </>
                          ) : (
                            // Other blocks: just hidden placeholder for spacing
                            <span style={{ visibility: 'hidden' }}>
                              {blockText || '\u200B'}
                            </span>
                          )}
                        </div>
                      );
                    });
                    
                    return blocks;
                  })()}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </EditorContainer>
  );
};

const ZoomProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [zoom, setZoom] = useState(1);
  
  return (
    <ZoomContext.Provider value={{ zoom, setZoom }}>
      {children}
    </ZoomContext.Provider>
  );
};

const toggleBlockData = (editorState: EditorState, key: BlockDataKey, value: string) => {
  const selection = editorState.getSelection();
  const content = editorState.getCurrentContent();
  const block = content.getBlockForKey(selection.getStartKey());
  const blockData = block.getData();
  const newData = blockData.set(key, value);
  
  const newContentState = Modifier.setBlockData(content, selection, newData);
  return EditorState.push(editorState, newContentState, 'change-block-data');
};

const EditorProvider: React.FC<{ 
  children: React.ReactNode;
  onAddToChat?: (text: string) => void;
}> = ({ children, onAddToChat }) => {
  const [editorState, setEditorState] = useState(() => EditorState.createEmpty());
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [autocompleteMode, setAutocompleteMode] = useState<AutocompleteMode>('sentence');

  const undo = useCallback(() => {
    const undoStack = editorState.getUndoStack();
    if (!undoStack.isEmpty()) {
      setEditorState(EditorState.undo(editorState));
    }
  }, [editorState]);

  const redo = useCallback(() => {
    const redoStack = editorState.getRedoStack();
    if (!redoStack.isEmpty()) {
      setEditorState(EditorState.redo(editorState));
    }
  }, [editorState]);

  const handleKeyCommand = useCallback((command: string, editorState: EditorState) => {
    if (command === 'undo' || command === 'command+z') {
      undo();
      return 'handled';
    }
    if (command === 'redo' || command === 'command+shift+z') {
      redo();
      return 'handled';
    }
    
    const newState = RichUtils.handleKeyCommand(editorState, command);
    if (newState) {
      setEditorState(newState);
      return 'handled';
    }
    return 'not-handled';
  }, [undo, redo]);

  const handleBeforeInput = useCallback((chars: string) => {
    return 'not-handled';
  }, []);

  const toggleInlineStyle = useCallback((style: string) => {
    let newState = editorState;
    
    if (style.startsWith('FONTSIZE-')) {
      // Remove any existing font size styles
      const currentStyles = newState.getCurrentInlineStyle();
      currentStyles.forEach(s => {
        if (s && s.startsWith('FONTSIZE-')) {
          newState = RichUtils.toggleInlineStyle(newState, s.toString());
        }
      });
      
      // Apply the new font size style
      newState = RichUtils.toggleInlineStyle(newState, style);
    } else {
      newState = RichUtils.toggleInlineStyle(newState, style);
    }
    
    setEditorState(newState);
  }, [editorState]);

  const toggleBlockType = useCallback((blockType: string) => {
    setEditorState(RichUtils.toggleBlockType(editorState, blockType));
  }, [editorState]);

  const toggleTextAlign = useCallback((align: string) => {
    setEditorState(state => toggleBlockData(state, 'textAlign', align));
  }, []);

  const toggleFontFamily = useCallback((font: string) => {
    setEditorState(state => toggleBlockData(state, 'fontFamily', font));
  }, []);

  const toggleFontSize = useCallback((size: string) => {
    setEditorState(state => toggleBlockData(state, 'fontSize', size));
  }, []);

  const toggleColor = useCallback((color: string) => {
    setEditorState(state => toggleBlockData(state, 'color', color));
  }, []);

  const setCustomFontSize = useCallback((size: number) => {
    setEditorState(state => toggleBlockData(state, 'fontSize', `${size}px`));
  }, []);

  const insertText = useCallback((text: string) => {
    let currentContent = editorState.getCurrentContent();
    let selection = editorState.getSelection();
    let newEditorState = editorState;
    
    // Split text by newlines to create proper blocks (like typing would)
    const paragraphs = text.split(/\n/);
    
    for (let i = 0; i < paragraphs.length; i++) {
      const paragraph = paragraphs[i];
      
      if (i > 0) {
        // Insert a block break (like pressing Enter)
        currentContent = Modifier.splitBlock(currentContent, selection);
        newEditorState = EditorState.push(newEditorState, currentContent, 'split-block');
        selection = newEditorState.getSelection();
        currentContent = newEditorState.getCurrentContent();
      }
      
      if (paragraph.length > 0) {
        // Insert the paragraph text
        currentContent = Modifier.insertText(currentContent, selection, paragraph);
        newEditorState = EditorState.push(newEditorState, currentContent, 'insert-characters');
        selection = newEditorState.getSelection();
        currentContent = newEditorState.getCurrentContent();
      }
    }
    
    // Set the final editor state
    setEditorState(newEditorState);
  }, [editorState]);

  const replaceText = useCallback((text: string) => {
    // First, clear all content by selecting all and removing
    const firstBlock = editorState.getCurrentContent().getFirstBlock();
    const lastBlock = editorState.getCurrentContent().getLastBlock();
    
    const selectAllSelection = editorState.getSelection().merge({
      anchorKey: firstBlock.getKey(),
      anchorOffset: 0,
      focusKey: lastBlock.getKey(),
      focusOffset: lastBlock.getLength(),
    });
    
    let currentContent = Modifier.removeRange(
      editorState.getCurrentContent(),
      selectAllSelection,
      'forward'
    );
    let newEditorState = EditorState.push(editorState, currentContent, 'remove-range');
    let selection = newEditorState.getSelection();
    
    // Now insert the new text with proper paragraph handling
    const paragraphs = text.split(/\n/);
    
    for (let i = 0; i < paragraphs.length; i++) {
      const paragraph = paragraphs[i];
      
      if (i > 0) {
        // Insert a block break (like pressing Enter)
        currentContent = Modifier.splitBlock(currentContent, selection);
        newEditorState = EditorState.push(newEditorState, currentContent, 'split-block');
        selection = newEditorState.getSelection();
        currentContent = newEditorState.getCurrentContent();
      }
      
      if (paragraph.length > 0) {
        // Insert the paragraph text
        currentContent = Modifier.insertText(currentContent, selection, paragraph);
        newEditorState = EditorState.push(newEditorState, currentContent, 'insert-characters');
        selection = newEditorState.getSelection();
        currentContent = newEditorState.getCurrentContent();
      }
    }
    
    // Set the final editor state
    setEditorState(newEditorState);
  }, [editorState]);

  const handleAddToChat = useCallback((text: string) => {
    // Only pass the trimmed text if it exists and we have a handler
    const trimmedText = text.trim();
    if (onAddToChat && trimmedText) {
      onAddToChat(trimmedText);
    }
  }, [onAddToChat]);

  return (
    <EditorContext.Provider
      value={{
        editorState,
        setEditorState,
        handleKeyCommand,
        handleBeforeInput,
        toggleInlineStyle,
        toggleBlockType,
        toggleTextAlign,
        toggleFontFamily,
        toggleFontSize,
        toggleColor,
        setCustomFontSize,
        insertText,
        replaceText,
        undo,
        redo,
        addToChat: handleAddToChat,
        suggestion,
        setSuggestion,
        autocompleteMode,
        setAutocompleteMode
      }}
    >
      {children}
    </EditorContext.Provider>
  );
};

const convertToHTML = (contentState: ContentState): string => {
  const html: string[] = [];
  let currentListType: string | null = null;
  
  contentState.getBlockMap().forEach((block) => {
    if (!block) return;
    
    const text = block.getText();
    const type = block.getType();
    const inlineStyles = block.getCharacterList()
      .map(char => char?.getStyle())
      .filter((style): style is Immutable.OrderedSet<string> => style !== undefined);
    const data = block.getData();

    // Close previous list if type changes
    if (currentListType && type !== currentListType) {
      html.push(`</${currentListType}>`);
      currentListType = null;
    }

    // Start new list if needed
    if ((type === 'unordered-list-item' || type === 'ordered-list-item') && type !== currentListType) {
      currentListType = type === 'unordered-list-item' ? 'ul' : 'ol';
      html.push(`<${currentListType}>`);
    }

    // Process block content
    let styledText = '';
    const textLength = text.length;
    
    for (let i = 0; i < textLength; i++) {
      const currentStyles = inlineStyles[i] || new Set();
      let currentChar = text[i];
      let spanStyles = '';

      // Handle inline styles
      if (currentStyles.has('BOLD')) spanStyles += 'font-weight: bold;';
      if (currentStyles.has('ITALIC')) spanStyles += 'font-style: italic;';
      if (currentStyles.has('UNDERLINE')) spanStyles += 'text-decoration: underline;';
      if (currentStyles.has('STRIKETHROUGH')) spanStyles += 'text-decoration: line-through;';
      if (currentStyles.has('CODE')) {
        spanStyles += 'font-family: monospace; background-color: #f0f0f0; padding: 0 4px; border-radius: 2px;';
      }
      if (currentStyles.has('SUBSCRIPT')) spanStyles += 'vertical-align: sub; font-size: smaller;';
      if (currentStyles.has('SUPERSCRIPT')) spanStyles += 'vertical-align: super; font-size: smaller;';

      // Handle highlight colors
      currentStyles.forEach(style => {
        if (style.startsWith('HIGHLIGHT-')) {
          const color = style.replace('HIGHLIGHT-', '').toLowerCase();
          switch (color) {
            case 'yellow': spanStyles += 'background-color: #fff9c4;'; break;
            case 'green': spanStyles += 'background-color: #c8e6c9;'; break;
            case 'blue': spanStyles += 'background-color: #bbdefb;'; break;
            default: break;
          }
        }
      });

      // Handle font sizes
      currentStyles.forEach(style => {
        if (style.startsWith('FONTSIZE-')) {
          const size = style.replace('FONTSIZE-', '');
          spanStyles += `font-size: ${size}pt;`;
        }
      });

      // Wrap styled text
      if (spanStyles) {
        currentChar = `<span style="${spanStyles}">${currentChar}</span>`;
      }

      styledText += currentChar;
    }

    // Handle block-level styles
    let blockStyles = '';
    
    // Text alignment
    const textAlign = data.get('textAlign');
    if (textAlign) blockStyles += `text-align: ${textAlign};`;

    // Font family
    const fontFamily = data.get('fontFamily');
    if (fontFamily) blockStyles += `font-family: ${fontFamily};`;

    // Font size
    const fontSize = data.get('fontSize');
    if (fontSize) blockStyles += `font-size: ${fontSize};`;

    // Color
    const color = data.get('color');
    if (color) blockStyles += `color: ${color};`;

    // Create the HTML element
    const styleAttr = blockStyles ? ` style="${blockStyles}"` : '';
    
    if (type === 'unordered-list-item' || type === 'ordered-list-item') {
      html.push(`<li${styleAttr}>${styledText}</li>`);
    } else {
      const element = type === 'header-one' ? 'h1' :
                     type === 'header-two' ? 'h2' :
                     type === 'header-three' ? 'h3' :
                     type === 'blockquote' ? 'blockquote' :
                     type === 'code-block' ? 'pre' :
                     'p';
      html.push(`<${element}${styleAttr}>${styledText}</${element}>`);
    }
  });

  // Close any open list
  if (currentListType) {
    html.push(`</${currentListType}>`);
  }

  return html.join('\n');
};

const TextEditor = {
  Provider: ({ children, onAddToChat }: { children: React.ReactNode; onAddToChat?: (text: string) => void }) => (
    <ZoomProvider>
      <EditorProvider onAddToChat={onAddToChat}>{children}</EditorProvider>
    </ZoomProvider>
  ),
  Toolbar,
  Content,
};

export default TextEditor; 