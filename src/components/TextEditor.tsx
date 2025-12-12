import React, { useState, useCallback, createContext, useContext, useRef, useEffect, useMemo } from 'react';
import { Editor, EditorState, RichUtils, Modifier, ContentBlock, getDefaultKeyBinding, getVisibleSelectionRect, SelectionState, ContentState, CompositeDecorator, AtomicBlockUtils } from 'draft-js';
import jsPDF from 'jspdf';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import { saveAs } from 'file-saver';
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
  blockKey: string; // Block where suggestion was created
}

type AutocompleteMode = 'off' | 'sentence' | 'medium' | 'shakespeare';

// Custom style map for inline styles (font sizes, colors)
const customStyleMap: { [key: string]: React.CSSProperties } = {
  // Font sizes
  'FONTSIZE-8': { fontSize: '8px' },
  'FONTSIZE-9': { fontSize: '9px' },
  'FONTSIZE-10': { fontSize: '10px' },
  'FONTSIZE-11': { fontSize: '11px' },
  'FONTSIZE-12': { fontSize: '12px' },
  'FONTSIZE-14': { fontSize: '14px' },
  'FONTSIZE-16': { fontSize: '16px' },
  'FONTSIZE-18': { fontSize: '18px' },
  'FONTSIZE-20': { fontSize: '20px' },
  'FONTSIZE-22': { fontSize: '22px' },
  'FONTSIZE-24': { fontSize: '24px' },
  'FONTSIZE-26': { fontSize: '26px' },
  'FONTSIZE-28': { fontSize: '28px' },
  'FONTSIZE-36': { fontSize: '36px' },
  'FONTSIZE-48': { fontSize: '48px' },
  'FONTSIZE-72': { fontSize: '72px' },
  // Highlights
  'HIGHLIGHT-YELLOW': { backgroundColor: '#fff9c4' },
  'HIGHLIGHT-GREEN': { backgroundColor: '#c8e6c9' },
  'HIGHLIGHT-BLUE': { backgroundColor: '#bbdefb' },
  'HIGHLIGHT-PINK': { backgroundColor: '#f8bbd0' },
  'HIGHLIGHT-ORANGE': { backgroundColor: '#ffe0b2' },
  'HIGHLIGHT-PURPLE': { backgroundColor: '#e1bee7' },
  'HIGHLIGHT-GRAY': { backgroundColor: '#f5f5f5' },
  'HIGHLIGHT-CYAN': { backgroundColor: '#b2ebf2' },
  'HIGHLIGHT-LIME': { backgroundColor: '#f0f4c3' },
  'HIGHLIGHT-PEACH': { backgroundColor: '#ffccbc' },
  // Subscript/Superscript
  'SUBSCRIPT': { fontSize: '0.8em', verticalAlign: 'sub' },
  'SUPERSCRIPT': { fontSize: '0.8em', verticalAlign: 'super' },
};

// Function to get style map including dynamic colors
const getCustomStyleMap = (colorStyles: { [key: string]: React.CSSProperties }) => {
  return { ...customStyleMap, ...colorStyles };
};

// Link decorator component
const LinkComponent: React.FC<{ contentState: ContentState; entityKey: string; children: React.ReactNode }> = (props) => {
  const { url } = props.contentState.getEntity(props.entityKey).getData();
  return (
    <a href={url} style={{ color: '#1976D2', textDecoration: 'underline' }} onClick={(e) => {
      e.preventDefault();
      window.open(url, '_blank');
    }}>
      {props.children}
    </a>
  );
};

// Find link entities in content
const findLinkEntities = (contentBlock: ContentBlock, callback: (start: number, end: number) => void, contentState: ContentState) => {
  contentBlock.findEntityRanges(
    (character) => {
      const entityKey = character.getEntity();
      return entityKey !== null && contentState.getEntity(entityKey).getType() === 'LINK';
    },
    callback
  );
};

// Decorator for links
const linkDecorator = {
  strategy: findLinkEntities,
  component: LinkComponent,
};

// Image component for atomic blocks
const ImageComponent: React.FC<{ contentState: ContentState; block: ContentBlock }> = (props) => {
  const entity = props.contentState.getEntity(props.block.getEntityAt(0));
  const { src } = entity.getData();
  return (
    <div style={{ textAlign: 'center', margin: '16px 0' }}>
      <img 
        src={src} 
        alt="" 
        style={{ 
          maxWidth: '100%', 
          height: 'auto', 
          borderRadius: '4px',
          boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)'
        }} 
      />
    </div>
  );
};

// Block renderer function for atomic blocks
const blockRendererFn = (contentBlock: ContentBlock, { getEditorState }: { getEditorState: () => EditorState }) => {
  if (contentBlock.getType() === 'atomic') {
    const editorState = getEditorState();
    const contentState = editorState.getCurrentContent();
    const entityKey = contentBlock.getEntityAt(0);
    if (entityKey) {
      const entity = contentState.getEntity(entityKey);
      if (entity.getType() === 'IMAGE') {
        return {
          component: ImageComponent,
          editable: false,
          props: {
            contentState,
            block: contentBlock,
          },
        };
      }
    }
  }
  return null;
};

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
  insertLink: (url: string) => void;
  insertImage: (url: string) => void;
  insertTable: (rows: number, cols: number) => void;
  undo: () => void;
  redo: () => void;
  addToChat?: (text: string) => void;
  suggestion: Suggestion | null;
  setSuggestion: (suggestion: Suggestion | null) => void;
  autocompleteMode: AutocompleteMode;
  setAutocompleteMode: (mode: AutocompleteMode) => void;
  viewMode: 'edit' | 'read' | 'focus';
  setViewMode: (mode: 'edit' | 'read' | 'focus') => void;
  versions: Array<{ id: number; timestamp: Date; preview: string; state: EditorState }>;
  restoreVersion: (id: number) => void;
  spellCheckEnabled: boolean;
  setSpellCheckEnabled: (enabled: boolean) => void;
}

export const EditorContext = createContext<EditorContextType | null>(null);

interface ZoomContextType {
  zoom: number;
  setZoom: (zoom: number | ((prev: number) => number)) => void;
}

interface ToolbarProps {
  onTogglePanel: () => void;
  isPanelOpen: boolean;
}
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
  flex: 1;
  min-width: 0;
  min-height: 40px;
  background: white;
  user-select: none;
`;

const ToolbarCenter = styled.div`
  display: flex;
  gap: 3px;
  flex: 1;
  min-width: 0;
  align-items: center;
  justify-content: flex-start;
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
  flex-shrink: 0;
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

const DropdownMenuStyled = styled.div<{ isOpen: boolean }>`
  position: absolute;
  top: 100%;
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

// Smart dropdown that auto-positions based on viewport edges
const DropdownMenu: React.FC<{
  isOpen: boolean;
  children: React.ReactNode;
  className?: string;
}> = ({ isOpen, children, className }) => {
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left?: string; right?: string }>({ left: '0' });

  useEffect(() => {
    if (isOpen && dropdownRef.current) {
      const rect = dropdownRef.current.getBoundingClientRect();
      const parentRect = dropdownRef.current.parentElement?.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      
      // Check if dropdown would overflow right edge
      if (rect.right > viewportWidth - 10) {
        setPosition({ right: '0', left: undefined });
      } 
      // Check if dropdown would overflow left edge
      else if (parentRect && parentRect.left + rect.width > viewportWidth - 10) {
        setPosition({ right: '0', left: undefined });
      }
      else {
        setPosition({ left: '0', right: undefined });
      }
    }
  }, [isOpen]);

  return (
    <DropdownMenuStyled 
      ref={dropdownRef} 
      isOpen={isOpen} 
      className={className}
      style={{ left: position.left, right: position.right }}
    >
      {children}
    </DropdownMenuStyled>
  );
};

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

const ColorPickerDropdownStyled = styled(DropdownMenuStyled)`
  width: 200px;
  padding: 8px;
`;

// Smart color picker dropdown
const ColorPickerDropdown: React.FC<{
  isOpen: boolean;
  children: React.ReactNode;
}> = ({ isOpen, children }) => {
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left?: string; right?: string }>({ left: '0' });

  useEffect(() => {
    if (isOpen && dropdownRef.current) {
      const rect = dropdownRef.current.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      
      if (rect.right > viewportWidth - 10) {
        setPosition({ right: '0', left: undefined });
      } else {
        setPosition({ left: '0', right: undefined });
      }
    }
  }, [isOpen]);

  return (
    <ColorPickerDropdownStyled 
      ref={dropdownRef} 
      isOpen={isOpen}
      style={{ left: position.left, right: position.right }}
    >
      {children}
    </ColorPickerDropdownStyled>
  );
};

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

// Modal components for dialogs
const ModalOverlay = styled.div`
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 10000;
`;

const ModalContent = styled.div`
  background: white;
  border-radius: 8px;
  padding: 20px;
  min-width: 400px;
  max-width: 500px;
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.15);
`;

const ModalTitle = styled.h3`
  margin: 0 0 16px 0;
  font-size: 18px;
  font-weight: 600;
  color: #333;
`;

const ModalInput = styled.input`
  width: 100%;
  padding: 10px 12px;
  border: 1px solid #d0d0d0;
  border-radius: 4px;
  font-size: 14px;
  margin-bottom: 12px;
  box-sizing: border-box;
  
  &:focus {
    outline: none;
    border-color: #2196F3;
    box-shadow: 0 0 0 2px rgba(33, 150, 243, 0.2);
  }
`;

const ModalLabel = styled.label`
  display: block;
  font-size: 13px;
  color: #666;
  margin-bottom: 4px;
`;

const ModalButtons = styled.div`
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
`;

const ModalButton = styled.button<{ primary?: boolean }>`
  padding: 8px 16px;
  border-radius: 4px;
  font-size: 14px;
  cursor: pointer;
  border: 1px solid ${props => props.primary ? '#2196F3' : '#d0d0d0'};
  background: ${props => props.primary ? '#2196F3' : 'white'};
  color: ${props => props.primary ? 'white' : '#333'};
  
  &:hover {
    background: ${props => props.primary ? '#1976D2' : '#f5f5f5'};
  }
`;

const LinkSpan = styled.a`
  color: #1976D2;
  text-decoration: underline;
  cursor: pointer;
  
  &:hover {
    color: #1565C0;
  }
`;

const ImageBlock = styled.div`
  text-align: center;
  margin: 16px 0;
  
  img {
    max-width: 100%;
    height: auto;
    border-radius: 4px;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
  }
`;

const FindReplacePanel = styled.div`
  position: fixed;
  top: 80px;
  right: 20px;
  background: white;
  border: 1px solid #d0d0d0;
  border-radius: 8px;
  padding: 16px;
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.15);
  z-index: 10000;
  min-width: 320px;
`;

const FindReplaceRow = styled.div`
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
  align-items: center;
`;

const FindReplaceInput = styled.input`
  flex: 1;
  padding: 8px 10px;
  border: 1px solid #d0d0d0;
  border-radius: 4px;
  font-size: 13px;
  
  &:focus {
    outline: none;
    border-color: #2196F3;
  }
`;

const FindReplaceButton = styled.button`
  padding: 6px 12px;
  border: 1px solid #d0d0d0;
  border-radius: 4px;
  background: white;
  cursor: pointer;
  font-size: 12px;
  
  &:hover {
    background: #f5f5f5;
  }
  
  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
`;

const FindReplaceClose = styled.button`
  position: absolute;
  top: 8px;
  right: 8px;
  background: none;
  border: none;
  cursor: pointer;
  font-size: 18px;
  color: #666;
  
  &:hover {
    color: #333;
  }
`;

const MatchCount = styled.span`
  font-size: 12px;
  color: #666;
  margin-left: 8px;
`;

const HighlightSpan = styled.span`
  background-color: #ffeb3b;
  border-radius: 2px;
`;

const VersionHistoryPanel = styled.div`
  position: fixed;
  top: 80px;
  left: 20px;
  background: white;
  border: 1px solid #d0d0d0;
  border-radius: 8px;
  padding: 16px;
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.15);
  z-index: 10000;
  min-width: 280px;
  max-height: 400px;
  overflow-y: auto;
`;

const VersionItem = styled.div<{ isActive?: boolean }>`
  padding: 8px 12px;
  border-radius: 4px;
  cursor: pointer;
  margin-bottom: 4px;
  background: ${props => props.isActive ? '#e3f2fd' : 'transparent'};
  border: 1px solid ${props => props.isActive ? '#2196F3' : 'transparent'};
  
  &:hover {
    background: ${props => props.isActive ? '#e3f2fd' : '#f5f5f5'};
  }
`;

const VersionTime = styled.div`
  font-size: 13px;
  font-weight: 500;
  color: #333;
`;

const VersionPreview = styled.div`
  font-size: 11px;
  color: #666;
  margin-top: 4px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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

const TabHint = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 8px;
  padding: 2px 6px;
  background: rgba(33, 150, 243, 0.1);
  border: 1px solid rgba(33, 150, 243, 0.3);
  border-radius: 4px;
  font-size: 11px;
  color: #1976D2;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  pointer-events: none;
  user-select: none;
  white-space: nowrap;
  vertical-align: middle;
`;

const TabKey = styled.span`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 1px 4px;
  background: #fff;
  border: 1px solid rgba(33, 150, 243, 0.4);
  border-radius: 3px;
  font-size: 10px;
  font-weight: 600;
  color: #1565C0;
  box-shadow: 0 1px 2px rgba(0,0,0,0.1);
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

const ToolbarLabel = styled.span`
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  background: linear-gradient(120deg, #2196F3, #1565C0);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  background-clip: text;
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
    insertLink,
    insertImage,
    insertTable,
    undo,
    redo,
    addToChat,
    autocompleteMode,
    setAutocompleteMode,
    viewMode,
    setViewMode,
    versions,
    restoreVersion,
    spellCheckEnabled,
    setSpellCheckEnabled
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
  const [wordCount, setWordCount] = useState({ words: 0, chars: 0 });
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  
  // Update word count when editor content changes
  useEffect(() => {
    const text = editorState.getCurrentContent().getPlainText();
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    const chars = text.length;
    setWordCount({ words, chars });
  }, [editorState]);
  
  // Modal states
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [showImageModal, setShowImageModal] = useState(false);
  const [imageUrl, setImageUrl] = useState('');
  const [showTableModal, setShowTableModal] = useState(false);
  const [tableRows, setTableRows] = useState(3);
  const [tableCols, setTableCols] = useState(3);
  const [showFindReplace, setShowFindReplace] = useState(false);
  const [findText, setFindText] = useState('');
  const [replaceTextValue, setReplaceTextValue] = useState('');
  const [matchCount, setMatchCount] = useState(0);
  
  // Export modal state
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportFileName, setExportFileName] = useState('document');
  const [exportFormat, setExportFormat] = useState<'txt' | 'md' | 'html' | 'pdf' | 'docx' | 'print'>('pdf');
  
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

  const handleExport = (format: string, fileName: string = 'document') => {
    const contentState = editorState.getCurrentContent();
    const plainText = contentState.getPlainText();
    const sanitizedFileName = fileName.replace(/[^a-zA-Z0-9-_]/g, '_') || 'document';
    
    if (format === 'pdf') {
      try {
        // Generate PDF using jsPDF
        const doc = new jsPDF({
          orientation: 'portrait',
          unit: 'pt',
          format: 'letter'
        });
        
        const pageWidth = doc.internal.pageSize.getWidth(); // 612 pt for letter
        const pageHeight = doc.internal.pageSize.getHeight(); // 792 pt for letter
        const margin = 72; // 1 inch margins
        const maxWidth = pageWidth - (margin * 2); // ~468 pt usable width
        const fontSize = 12;
        const lineHeight = fontSize * 1.5; // 18pt line height
        let y = margin + fontSize; // Start below margin, accounting for text baseline
        
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(fontSize);
        
        // Handle empty text
        const textToExport = plainText || ' ';
        
        // Split by paragraphs first (preserve line breaks)
        const paragraphs = textToExport.split('\n');
        
        for (const paragraph of paragraphs) {
          // Split each paragraph into lines that fit the page width
          const lines = doc.splitTextToSize(paragraph || ' ', maxWidth);
          
          for (const line of lines) {
            // Check if we need a new page
            if (y + lineHeight > pageHeight - margin) {
              doc.addPage();
              y = margin + fontSize;
            }
            
            // Use text with maxWidth option to ensure proper wrapping
            doc.text(line || '', margin, y, { maxWidth: maxWidth });
            y += lineHeight;
          }
        }
        
        // Save with custom filename
        doc.save(`${sanitizedFileName}.pdf`);
      } catch (error) {
        console.error('PDF export error:', error);
        alert('Failed to export PDF. Please try again.');
      }
      return;
    }
    
    if (format === 'docx') {
      try {
        // Generate Word document using docx library
        const paragraphs = plainText.split('\n').map(line => 
          new Paragraph({
            children: [new TextRun(line || '')],
          })
        );
        
        const doc = new Document({
          sections: [{
            properties: {},
            children: paragraphs,
          }],
        });
        
        Packer.toBlob(doc).then(blob => {
          saveAs(blob, `${sanitizedFileName}.docx`);
        });
      } catch (error) {
        console.error('Word export error:', error);
        alert('Failed to export Word document. Please try again.');
      }
      return;
    }
    
    let content: string;
    let mimeType: string;
    
    switch (format) {
      case 'html':
        content = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${sanitizedFileName}</title>
  <style>
    body { font-family: Arial, sans-serif; line-height: 1.6; max-width: 800px; margin: 40px auto; padding: 20px; }
    h1 { font-size: 2em; margin-bottom: 0.5em; }
    h2 { font-size: 1.5em; margin-bottom: 0.5em; }
    h3 { font-size: 1.2em; margin-bottom: 0.5em; }
    blockquote { border-left: 3px solid #ccc; margin: 1em 0; padding-left: 1em; font-style: italic; }
    pre { background: #f5f5f5; padding: 1em; border-radius: 4px; overflow-x: auto; }
  </style>
</head>
<body>
${plainText.split('\n').map(line => `<p>${line || '&nbsp;'}</p>`).join('\n')}
</body>
</html>`;
        mimeType = 'text/html';
        break;
      case 'md':
        content = plainText;
        mimeType = 'text/markdown';
        break;
      default: // txt
        content = plainText;
        mimeType = 'text/plain';
    }
    
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizedFileName}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportSubmit = () => {
    if (exportFormat === 'print') {
      handlePrint();
    } else {
      handleExport(exportFormat, exportFileName);
    }
    setShowExportModal(false);
    setExportFileName('document');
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

  // Store the selection before interacting with inputs/selects
  const savedSelectionRef = useRef(editorState.getSelection());

  // Prevent toolbar clicks from stealing focus from editor
  const handleToolbarMouseDown = (e: React.MouseEvent) => {
    // Save current selection before any toolbar interaction
    savedSelectionRef.current = editorState.getSelection();
    
    // Don't prevent default for inputs and selects so they still work
    const target = e.target as HTMLElement;
    if (target.tagName !== 'INPUT' && target.tagName !== 'SELECT') {
      e.preventDefault();
    }
  };

  // Restore selection after applying a style
  const restoreSelection = useCallback(() => {
    if (savedSelectionRef.current && !savedSelectionRef.current.isCollapsed()) {
      setTimeout(() => {
        setEditorState(EditorState.forceSelection(editorState, savedSelectionRef.current));
      }, 0);
    }
  }, [editorState, setEditorState]);

  // Find text in content and count matches
  const countMatches = useCallback((searchText: string) => {
    if (!searchText) {
      setMatchCount(0);
      return 0;
    }
    const content = editorState.getCurrentContent().getPlainText();
    const regex = new RegExp(searchText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    const matches = content.match(regex);
    const count = matches ? matches.length : 0;
    setMatchCount(count);
    return count;
  }, [editorState]);

  // Effect to update match count when find text changes
  useEffect(() => {
    countMatches(findText);
  }, [findText, editorState, countMatches]);

  // Replace first occurrence
  const handleReplace = useCallback(() => {
    if (!findText) return;
    
    const contentState = editorState.getCurrentContent();
    const blocks = contentState.getBlocksAsArray();
    
    for (const block of blocks) {
      const text = block.getText();
      const index = text.toLowerCase().indexOf(findText.toLowerCase());
      
      if (index !== -1) {
        const blockKey = block.getKey();
        const selection = SelectionState.createEmpty(blockKey).merge({
          anchorOffset: index,
          focusOffset: index + findText.length,
        });
        
        const newContent = Modifier.replaceText(contentState, selection, replaceTextValue);
        const newEditorState = EditorState.push(editorState, newContent, 'insert-characters');
        setEditorState(newEditorState);
        break;
      }
    }
  }, [editorState, findText, replaceTextValue, setEditorState]);

  // Replace all occurrences
  const handleReplaceAll = useCallback(() => {
    if (!findText) return;
    
    let contentState = editorState.getCurrentContent();
    let replaced = true;
    
    while (replaced) {
      replaced = false;
      const blocks = contentState.getBlocksAsArray();
      
      for (const block of blocks) {
        const text = block.getText();
        const index = text.toLowerCase().indexOf(findText.toLowerCase());
        
        if (index !== -1) {
          const blockKey = block.getKey();
          const selection = SelectionState.createEmpty(blockKey).merge({
            anchorOffset: index,
            focusOffset: index + findText.length,
          });
          
          contentState = Modifier.replaceText(contentState, selection, replaceTextValue);
          replaced = true;
          break;
        }
      }
    }
    
    const newEditorState = EditorState.push(editorState, contentState, 'insert-characters');
    setEditorState(newEditorState);
  }, [editorState, findText, replaceTextValue, setEditorState]);

  return (
    <>
    <ToolbarContainer onMouseDown={handleToolbarMouseDown}>
      <ToolbarCenter>
        {/* Undo/Redo */}
        <ToolbarGroup>
          <ToolbarButton onClick={undo} title="Undo (⌘Z)">Undo</ToolbarButton>
          <ToolbarButton onClick={redo} title="Redo (⌘⇧Z)">Redo</ToolbarButton>
        </ToolbarGroup>

        {/* Font controls */}
        <ToolbarGroup>
          <ToolbarDropdown className="toolbar-dropdown">
            <ToolbarButton
              onClick={() => handleDropdownClick('font')}
              title="Font family"
              style={{ minWidth: '80px', justifyContent: 'space-between' }}
            >
              {currentFont} ▾
            </ToolbarButton>
            <DropdownMenu isOpen={openDropdown === 'font'}>
              <DropdownItem 
                className={currentFont === 'Arial' ? 'active' : ''}
                onClick={() => { toggleFontFamily('Arial'); setOpenDropdown(null); }}
                style={{ fontFamily: 'Arial' }}
              >
                Arial
              </DropdownItem>
              <DropdownItem 
                className={currentFont === 'Times' ? 'active' : ''}
                onClick={() => { toggleFontFamily('Times'); setOpenDropdown(null); }}
                style={{ fontFamily: 'Times New Roman, Times, serif' }}
              >
                Times
              </DropdownItem>
              <DropdownItem 
                className={currentFont === 'Georgia' ? 'active' : ''}
                onClick={() => { toggleFontFamily('Georgia'); setOpenDropdown(null); }}
                style={{ fontFamily: 'Georgia, serif' }}
              >
                Georgia
              </DropdownItem>
              <DropdownItem 
                className={currentFont === 'Courier' ? 'active' : ''}
                onClick={() => { toggleFontFamily('Courier'); setOpenDropdown(null); }}
                style={{ fontFamily: 'Courier New, Courier, monospace' }}
              >
                Courier
              </DropdownItem>
            </DropdownMenu>
          </ToolbarDropdown>
          <ToolbarInput
            type="number"
            min="8"
            max="72"
            value={fontSize}
            onChange={(e) => {
              handleFontSizeChange(e);
              restoreSelection();
            }}
            title="Font Size"
          />
        </ToolbarGroup>

        {/* Basic formatting */}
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
        </ToolbarGroup>

        {/* Colors */}
        <ToolbarGroup>
          <ToolbarDropdown className="toolbar-dropdown">
            <ToolbarButton
              onClick={() => handleDropdownClick('text-color')}
              title="Text Color"
            >
              Color ▾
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
              title="Highlight text"
            >
              Highlight ▾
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

        {/* Paragraph formatting dropdown */}
        <ToolbarGroup>
          <ToolbarDropdown className="toolbar-dropdown">
            <ToolbarButton
              onClick={() => handleDropdownClick('paragraph')}
              title="Paragraph formatting options"
            >
              Format ▾
            </ToolbarButton>
            <DropdownMenu isOpen={openDropdown === 'paragraph'}>
              <DropdownItem
                className={currentAlignment === 'left' ? 'active' : ''}
                onClick={() => toggleTextAlign('left')}
              >
                ← Align Left
              </DropdownItem>
              <DropdownItem
                className={currentAlignment === 'center' ? 'active' : ''}
                onClick={() => toggleTextAlign('center')}
              >
                ↔ Align Center
              </DropdownItem>
              <DropdownItem
                className={currentAlignment === 'right' ? 'active' : ''}
                onClick={() => toggleTextAlign('right')}
              >
                → Align Right
              </DropdownItem>
              <DropdownItem
                className={currentAlignment === 'justify' ? 'active' : ''}
                onClick={() => toggleTextAlign('justify')}
              >
                ⇔ Justify
              </DropdownItem>
              <DropdownItem style={{ borderTop: '1px solid #e0e0e0', marginTop: '4px', paddingTop: '6px' }}
                className={blockType === 'unordered-list-item' ? 'active' : ''}
                onClick={() => toggleBlockType('unordered-list-item')}
              >
                • Bullet List
              </DropdownItem>
              <DropdownItem
                className={blockType === 'ordered-list-item' ? 'active' : ''}
                onClick={() => toggleBlockType('ordered-list-item')}
              >
                1. Numbered List
              </DropdownItem>
              <DropdownItem style={{ borderTop: '1px solid #e0e0e0', marginTop: '4px', paddingTop: '6px' }}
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
            </DropdownMenu>
          </ToolbarDropdown>
        </ToolbarGroup>

        {/* Insert dropdown */}
        <ToolbarGroup>
          <ToolbarDropdown className="toolbar-dropdown">
            <ToolbarButton
              onClick={() => handleDropdownClick('insert')}
              title="Insert elements"
            >
              Insert ▾
            </ToolbarButton>
            <DropdownMenu isOpen={openDropdown === 'insert'}>
              <DropdownItem onClick={() => { setShowTableModal(true); setOpenDropdown(null); }}>
                ⊞ Table
              </DropdownItem>
              <DropdownItem onClick={() => { setShowImageModal(true); setOpenDropdown(null); }}>
                🖼 Image
              </DropdownItem>
              <DropdownItem onClick={() => { setShowLinkModal(true); setOpenDropdown(null); }}>
                🔗 Link
              </DropdownItem>
            </DropdownMenu>
          </ToolbarDropdown>
        </ToolbarGroup>

        {/* AI/Chat */}
        <ToolbarGroup>
          <ToolbarLabel>Autocomplete Mode:</ToolbarLabel>
          <ToolbarDropdown className="toolbar-dropdown">
            <ToolbarButton
              onClick={() => handleDropdownClick('autocomplete')}
              title="AI writing style for autocomplete suggestions"
              style={{ minWidth: '160px', justifyContent: 'space-between' }}
            >
              {autocompleteMode === 'off' ? 'Off' :
               autocompleteMode === 'sentence' ? 'Sentence Completion' : 
               autocompleteMode === 'medium' ? 'Paragraph Completion' : 'Shakespeare Mode'} ▾
            </ToolbarButton>
            <DropdownMenu isOpen={openDropdown === 'autocomplete'}>
              <DropdownItem 
                className={autocompleteMode === 'off' ? 'active' : ''}
                onClick={() => { setAutocompleteMode('off'); setOpenDropdown(null); }}
              >
                Off
              </DropdownItem>
              <DropdownItem 
                className={autocompleteMode === 'sentence' ? 'active' : ''}
                onClick={() => { setAutocompleteMode('sentence'); setOpenDropdown(null); }}
              >
                Sentence Completion
              </DropdownItem>
              <DropdownItem 
                className={autocompleteMode === 'medium' ? 'active' : ''}
                onClick={() => { setAutocompleteMode('medium'); setOpenDropdown(null); }}
              >
                Paragraph Completion
              </DropdownItem>
              <DropdownItem 
                className={autocompleteMode === 'shakespeare' ? 'active' : ''}
                onClick={() => { setAutocompleteMode('shakespeare'); setOpenDropdown(null); }}
              >
                Shakespeare Mode
              </DropdownItem>
            </DropdownMenu>
          </ToolbarDropdown>
        </ToolbarGroup>
      </ToolbarCenter>

      <ToolbarRight>
        {/* Word count - compact */}
        <CountBadge title="Word count">
          <span>{wordCount.words}w</span>
        </CountBadge>

        {/* More options dropdown */}
        <ToolbarGroup>
          <ToolbarDropdown className="toolbar-dropdown">
            <ToolbarButton
              onClick={() => handleDropdownClick('more')}
              title="More options"
            >
              More ▾
            </ToolbarButton>
            <DropdownMenu isOpen={openDropdown === 'more'}>
              <DropdownItem onClick={() => setShowVersionHistory(!showVersionHistory)}>
                🕒 Version History
              </DropdownItem>
              <DropdownItem onClick={() => { setShowFindReplace(true); setOpenDropdown(null); }}>
                🔍 Find & Replace
              </DropdownItem>
              <DropdownItem 
                className={spellCheckEnabled ? 'active' : ''}
                onClick={() => { setSpellCheckEnabled(!spellCheckEnabled); setOpenDropdown(null); }}
              >
                ✓ Spell Check {spellCheckEnabled ? '(On)' : '(Off)'}
              </DropdownItem>
              <DropdownItem style={{ borderTop: '1px solid #e0e0e0', marginTop: '4px', paddingTop: '6px' }}
                className={viewMode === 'edit' ? 'active' : ''}
                onClick={() => setViewMode('edit')}
              >
                ✎ Edit Mode
              </DropdownItem>
              <DropdownItem
                className={viewMode === 'read' ? 'active' : ''}
                onClick={() => setViewMode('read')}
              >
                👁 Read Mode
              </DropdownItem>
              <DropdownItem
                className={viewMode === 'focus' ? 'active' : ''}
                onClick={() => setViewMode('focus')}
              >
                ⚡ Focus Mode
              </DropdownItem>
            </DropdownMenu>
          </ToolbarDropdown>
        </ToolbarGroup>

        {/* Export and print */}
        <ToolbarGroup>
          <ToolbarButton
            onClick={() => setShowExportModal(true)}
            title="Export or print document"
            style={{
              minWidth: '100px',
              background: 'linear-gradient(white, white) padding-box, linear-gradient(135deg, #2196F3, #1565C0) border-box',
              border: '2px solid transparent',
              borderRadius: '6px',
              fontWeight: 600,
              color: '#1565C0'
            }}
          >
            Export
          </ToolbarButton>
        </ToolbarGroup>
      </ToolbarRight>
    </ToolbarContainer>

      {/* Export Modal */}
      {showExportModal && (
        <ModalOverlay onClick={() => setShowExportModal(false)}>
          <ModalContent onClick={(e) => e.stopPropagation()} style={{ maxWidth: '400px' }}>
            <ModalTitle>Export Document</ModalTitle>
            
            <ModalLabel>File Name</ModalLabel>
            <ModalInput
              type="text"
              value={exportFileName}
              onChange={(e) => setExportFileName(e.target.value)}
              placeholder="Enter file name"
              autoFocus
            />
            
            <ModalLabel style={{ marginTop: '16px' }}>Format</ModalLabel>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', padding: '8px', borderRadius: '6px', background: exportFormat === 'pdf' ? '#e3f2fd' : 'transparent' }}>
                <input
                  type="radio"
                  name="exportFormat"
                  checked={exportFormat === 'pdf'}
                  onChange={() => setExportFormat('pdf')}
                />
                <span>📑 PDF Document (.pdf)</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', padding: '8px', borderRadius: '6px', background: exportFormat === 'docx' ? '#e3f2fd' : 'transparent' }}>
                <input
                  type="radio"
                  name="exportFormat"
                  checked={exportFormat === 'docx'}
                  onChange={() => setExportFormat('docx')}
                />
                <span>📘 Word Document (.docx)</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', padding: '8px', borderRadius: '6px', background: exportFormat === 'txt' ? '#e3f2fd' : 'transparent' }}>
                <input
                  type="radio"
                  name="exportFormat"
                  checked={exportFormat === 'txt'}
                  onChange={() => setExportFormat('txt')}
                />
                <span>📄 Plain Text (.txt)</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', padding: '8px', borderRadius: '6px', background: exportFormat === 'md' ? '#e3f2fd' : 'transparent' }}>
                <input
                  type="radio"
                  name="exportFormat"
                  checked={exportFormat === 'md'}
                  onChange={() => setExportFormat('md')}
                />
                <span>📝 Markdown (.md)</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', padding: '8px', borderRadius: '6px', background: exportFormat === 'html' ? '#e3f2fd' : 'transparent' }}>
                <input
                  type="radio"
                  name="exportFormat"
                  checked={exportFormat === 'html'}
                  onChange={() => setExportFormat('html')}
                />
                <span>🌐 HTML Document (.html)</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', padding: '8px', borderRadius: '6px', background: exportFormat === 'print' ? '#e3f2fd' : 'transparent', borderTop: '1px solid #e0e0e0', marginTop: '8px', paddingTop: '12px' }}>
                <input
                  type="radio"
                  name="exportFormat"
                  checked={exportFormat === 'print'}
                  onChange={() => setExportFormat('print')}
                />
                <span>🖨️ Print Document</span>
              </label>
            </div>
            
            <ModalButtons>
              <ModalButton onClick={() => setShowExportModal(false)}>
                Cancel
              </ModalButton>
              <ModalButton 
                primary 
                onClick={handleExportSubmit}
                disabled={exportFormat !== 'print' && !exportFileName.trim()}
              >
                {exportFormat === 'print' ? 'Print' : 'Download'}
              </ModalButton>
            </ModalButtons>
          </ModalContent>
        </ModalOverlay>
      )}

      {/* Link Modal */}
      {showLinkModal && (
        <ModalOverlay onClick={() => setShowLinkModal(false)}>
          <ModalContent onClick={(e) => e.stopPropagation()}>
            <ModalTitle>Insert Link</ModalTitle>
            <ModalLabel>URL</ModalLabel>
            <ModalInput
              type="url"
              placeholder="https://example.com"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter' && linkUrl.trim()) {
                  insertLink(linkUrl.trim());
                  setLinkUrl('');
                  setShowLinkModal(false);
                }
              }}
            />
            <ModalButtons>
              <ModalButton onClick={() => { setShowLinkModal(false); setLinkUrl(''); }}>
                Cancel
              </ModalButton>
              <ModalButton 
                primary 
                onClick={() => {
                  if (linkUrl.trim()) {
                    insertLink(linkUrl.trim());
                    setLinkUrl('');
                    setShowLinkModal(false);
                  }
                }}
              >
                Insert
              </ModalButton>
            </ModalButtons>
          </ModalContent>
        </ModalOverlay>
      )}

      {/* Image Modal */}
      {showImageModal && (
        <ModalOverlay onClick={() => setShowImageModal(false)}>
          <ModalContent onClick={(e) => e.stopPropagation()}>
            <ModalTitle>Insert Image</ModalTitle>
            <ModalLabel>Image URL</ModalLabel>
            <ModalInput
              type="url"
              placeholder="https://example.com/image.jpg"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter' && imageUrl.trim()) {
                  insertImage(imageUrl.trim());
                  setImageUrl('');
                  setShowImageModal(false);
                }
              }}
            />
            <ModalButtons>
              <ModalButton onClick={() => { setShowImageModal(false); setImageUrl(''); }}>
                Cancel
              </ModalButton>
              <ModalButton 
                primary 
                onClick={() => {
                  if (imageUrl.trim()) {
                    insertImage(imageUrl.trim());
                    setImageUrl('');
                    setShowImageModal(false);
                  }
                }}
              >
                Insert
              </ModalButton>
            </ModalButtons>
          </ModalContent>
        </ModalOverlay>
      )}

      {/* Table Modal */}
      {showTableModal && (
        <ModalOverlay onClick={() => setShowTableModal(false)}>
          <ModalContent onClick={(e) => e.stopPropagation()}>
            <ModalTitle>Insert Table</ModalTitle>
            <div style={{ display: 'flex', gap: '16px' }}>
              <div style={{ flex: 1 }}>
                <ModalLabel>Rows</ModalLabel>
                <ModalInput
                  type="number"
                  min="1"
                  max="20"
                  value={tableRows}
                  onChange={(e) => setTableRows(Math.max(1, parseInt(e.target.value) || 1))}
                  autoFocus
                />
              </div>
              <div style={{ flex: 1 }}>
                <ModalLabel>Columns</ModalLabel>
                <ModalInput
                  type="number"
                  min="1"
                  max="10"
                  value={tableCols}
                  onChange={(e) => setTableCols(Math.max(1, parseInt(e.target.value) || 1))}
                />
              </div>
            </div>
            <ModalButtons>
              <ModalButton onClick={() => setShowTableModal(false)}>
                Cancel
              </ModalButton>
              <ModalButton 
                primary 
                onClick={() => {
                  insertTable(tableRows, tableCols);
                  setShowTableModal(false);
                }}
              >
                Insert
              </ModalButton>
            </ModalButtons>
          </ModalContent>
        </ModalOverlay>
      )}

      {/* Find & Replace Panel */}
      {showFindReplace && (
        <FindReplacePanel>
          <FindReplaceClose onClick={() => setShowFindReplace(false)}>×</FindReplaceClose>
          <div style={{ fontWeight: 600, marginBottom: '12px' }}>Find & Replace</div>
          <FindReplaceRow>
            <FindReplaceInput
              type="text"
              placeholder="Find..."
              value={findText}
              onChange={(e) => setFindText(e.target.value)}
              autoFocus
            />
            <MatchCount>{matchCount} found</MatchCount>
          </FindReplaceRow>
          <FindReplaceRow>
            <FindReplaceInput
              type="text"
              placeholder="Replace with..."
              value={replaceTextValue}
              onChange={(e) => setReplaceTextValue(e.target.value)}
            />
          </FindReplaceRow>
          <FindReplaceRow>
            <FindReplaceButton onClick={handleReplace} disabled={!findText || matchCount === 0}>
              Replace
            </FindReplaceButton>
            <FindReplaceButton onClick={handleReplaceAll} disabled={!findText || matchCount === 0}>
              Replace All
            </FindReplaceButton>
          </FindReplaceRow>
        </FindReplacePanel>
      )}

      {/* Version History Panel */}
      {showVersionHistory && (
        <VersionHistoryPanel>
          <FindReplaceClose onClick={() => setShowVersionHistory(false)}>×</FindReplaceClose>
          <div style={{ fontWeight: 600, marginBottom: '12px' }}>Version History</div>
          {versions.length === 0 ? (
            <div style={{ color: '#666', fontSize: '13px' }}>
              No versions saved yet. Versions are saved automatically as you type.
            </div>
          ) : (
            versions.map((version) => (
              <VersionItem 
                key={version.id}
                onClick={() => {
                  restoreVersion(version.id);
                  setShowVersionHistory(false);
                }}
              >
                <VersionTime>
                  {version.timestamp.toLocaleTimeString()} - {version.timestamp.toLocaleDateString()}
                </VersionTime>
                <VersionPreview>{version.preview || '(empty)'}</VersionPreview>
              </VersionItem>
            ))
          )}
        </VersionHistoryPanel>
      )}
    </>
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

        // Smart context-aware base prompt that analyzes the document
        const contextAwareBase = `You are an intelligent writing assistant. Before completing, ANALYZE the document to understand:
1. DOCUMENT TYPE: Is this an essay, story, email, report, poem, script, code, letter, blog post, academic paper, etc.?
2. WRITING STYLE: Is it formal, casual, technical, creative, journalistic, conversational?
3. TONE: Serious, humorous, professional, intimate, dramatic, objective?
4. VOICE: First person, third person, active, passive?
5. SPECIAL PATTERNS: Poetry (check for rhyme scheme, meter, stanza patterns), lists, dialogue, technical terminology?

MATCH the user's exact style, vocabulary level, sentence structure, and patterns. If it's poetry, maintain the rhyme scheme and meter. If formal, stay formal. If casual, stay casual.`;

        switch (mode) {
          case 'shakespeare':
            systemPrompt = `${contextAwareBase}

Continue the document with multiple paragraphs that directly follow from and expand on the existing content. Stay on topic - don't start new unrelated stories. Write extensively but always as a natural continuation matching the detected style and type. Output ONLY the continuation text.`;
            temperature = 0.7;
            tokens = 600;
            break;
          case 'sentence':
            systemPrompt = `${contextAwareBase}

Complete the current sentence only. Match the writing style exactly. If poetry, maintain the rhyme/meter. If technical, use precise terminology. If [Start new paragraph here], write just one sentence that follows logically. Output ONLY the new text - no quotes, no explanations.`;
            temperature = 0.7;
            tokens = maxTokens;
            break;
          case 'medium':
            systemPrompt = `${contextAwareBase}

Continue naturally with a few sentences or a short paragraph. Match the document's style, tone, and patterns exactly. Output ONLY the new text.`;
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
  
  const { editorState, setEditorState, handleBeforeInput, addToChat, autocompleteMode, viewMode, spellCheckEnabled } = context;
  const editorRef = useRef<Editor>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [buttonPosition, setButtonPosition] = useState<{ top: number; left: number } | null>(null);
  const [selectedText, setSelectedText] = useState('');
  
  const { openai, getCompletion, error } = useOpenAI(process.env.REACT_APP_OPENAI_API_KEY);
  const { suggestion, updateSuggestion, clearSuggestion } = useSuggestionState();
  const [isRequesting, setIsRequesting] = useState(false);
  
  // Ref for debounced suggestion refresh - triggers after user stops typing
  const lastContentRef = useRef<string>('');
  const pendingRefreshRef = useRef<NodeJS.Timeout | null>(null);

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
    
    // Clear suggestion if document is empty - just show placeholder
    const allBlocksForCheck = content.getBlocksAsArray();
    const documentHasText = allBlocksForCheck.some(b => b.getText().trim().length > 0);
    if (!documentHasText) {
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
            endOffset: cursorPosition + processedSuggestion.length,
            blockKey: selection.getStartKey() // Store the block where suggestion was created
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
    
    // Check if document has ANY text at all
    const hasAnyText = allBlocks.some(b => b.getText().trim().length > 0);
    
    const shouldRequest = hasAnyText && isAtEndOfBlock && 
      (text.trim().length >= 2 || (text.trim().length === 0 && hasDocContext)) &&
      (!suggestion || text.length <= suggestion.startOffset);
    
    // Cancel any pending refresh timeout
    if (pendingRefreshRef.current) {
      clearTimeout(pendingRefreshRef.current);
      pendingRefreshRef.current = null;
    }
    
    // Track full content including spaces for change detection
    const fullBlockText = block.getText();
    const contentChanged = fullBlockText !== lastContentRef.current;
    lastContentRef.current = fullBlockText;
    
    // Always schedule a refresh after ANY change (including spaces)
    if (shouldRequest || contentChanged) {
      pendingRefreshRef.current = setTimeout(() => {
        if (!isRequesting) {
          requestSuggestion();
        }
      }, 400); // Consistent delay for all refreshes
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

  // Focus mode styles
  const focusModeStyles: React.CSSProperties = viewMode === 'focus' ? {
    maxWidth: '700px',
    margin: '0 auto',
    padding: '40px',
    background: '#fafafa',
    minHeight: '100%',
    boxShadow: 'inset 0 0 100px rgba(0,0,0,0.03)'
  } : {};

  return (
    <EditorContainer zoom={1} style={focusModeStyles}>
      {error && viewMode !== 'focus' && (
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
          cursor: viewMode === 'read' ? 'default' : 'text',
          display: 'flex',
          flexDirection: 'column'
        }}
        onClick={handleSelectionChange}
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={spellCheckEnabled}
      >
        <Editor
          ref={editorRef}
          editorState={editorState}
          onChange={handleEditorChange}
          handleKeyCommand={handleEditorKeyCommand}
          keyBindingFn={keyBindingFn}
          customStyleMap={customStyleMap}
          readOnly={viewMode === 'read'}
          blockRendererFn={(block) => blockRendererFn(block, { getEditorState: () => editorState })}
          customStyleFn={(style) => {
            // Handle dynamic color styles - style is an OrderedSet of style strings
            const styles: React.CSSProperties = {};
            style.forEach((s?: string) => {
              if (s && s.startsWith('COLOR-')) {
                styles.color = `#${s.replace('COLOR-', '')}`;
              }
            });
            return styles;
          }}
          blockStyleFn={(block) => {
            const data = block.getData();
            const classes: string[] = [];
            
            const font = data.get('fontFamily');
            if (font) {
              classes.push(`font-${font.toLowerCase()}`);
            }
            
            const align = data.get('textAlign');
            if (align) {
              classes.push(`text-${align}`);
            }
            
            return classes.join(' ');
          }}
          placeholder="Start typing..."
          spellCheck={spellCheckEnabled}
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
                    // Use the stored blockKey from when suggestion was created, not current selection
                    const suggestionBlockKey = suggestion.blockKey;
                    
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
                      
                      const isSuggestionBlock = key === suggestionBlockKey;
                      const blockText = block.getText();
                      const currentIndex = blockIndex++;
                      
                      // Get the page break margin from the actual block (if any)
                      const pageBreakMargin = blockMargins.get(currentIndex) || '';
                      
                      // For the suggestion block, show hidden text + inline suggestion
                      // For other blocks, just show the hidden text for spacing
                      blocks.push(
                        <div key={key} style={{ 
                          position: 'relative', 
                          minHeight: '1.5em',
                          whiteSpace: 'pre-wrap',
                          marginBottom: pageBreakMargin || undefined
                        }}>
                          {isSuggestionBlock ? (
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
                                  // Single paragraph - render inline with Tab hint
                                  return (
                                    <>
                                      <InlineSuggestion>{suggestion.text}</InlineSuggestion>
                                      <TabHint>
                                        <TabKey>⇥ Tab</TabKey>
                                        to accept
                                      </TabHint>
                                    </>
                                  );
                                }
                                // Multiple paragraphs - render each as block for page breaks
                                return (
                                  <>
                                    {suggestionParts.map((part, idx) => (
                                      <InlineSuggestion 
                                        key={idx} 
                                        style={{ 
                                          display: idx === 0 ? 'inline' : 'block',
                                          marginTop: idx > 0 ? '1em' : undefined
                                        }}
                                      >
                                        {part}
                                      </InlineSuggestion>
                                    ))}
                                    <TabHint style={{ display: 'inline-block', marginTop: '4px' }}>
                                      <TabKey>⇥ Tab</TabKey>
                                      to accept
                                    </TabHint>
                                  </>
                                );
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

// Create decorator with link support
const createDecorator = () => new CompositeDecorator([linkDecorator]);

const EditorProvider: React.FC<{ 
  children: React.ReactNode;
  onAddToChat?: (text: string) => void;
}> = ({ children, onAddToChat }) => {
  const [editorState, setEditorState] = useState(() => 
    EditorState.createEmpty(createDecorator())
  );
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [autocompleteMode, setAutocompleteMode] = useState<AutocompleteMode>('sentence');
  const [viewMode, setViewMode] = useState<'edit' | 'read' | 'focus'>('edit');
  const [spellCheckEnabled, setSpellCheckEnabled] = useState(true);
  const [versions, setVersions] = useState<Array<{ id: number; timestamp: Date; preview: string; state: EditorState }>>([]);
  const versionIdRef = useRef(0);
  const lastSaveRef = useRef<string>('');

  // Listen for new document event
  useEffect(() => {
    const handleNewDocument = () => {
      setEditorState(EditorState.createEmpty(createDecorator()));
      setSuggestion(null);
      setVersions([]);
      lastSaveRef.current = '';
    };
    
    window.addEventListener('newDocument', handleNewDocument);
    return () => window.removeEventListener('newDocument', handleNewDocument);
  }, []);

  // Save version when content changes significantly (debounced)
  useEffect(() => {
    const currentText = editorState.getCurrentContent().getPlainText();
    // Only save if text has changed significantly (more than 50 characters difference)
    if (Math.abs(currentText.length - lastSaveRef.current.length) > 50 || 
        (currentText.length > 0 && lastSaveRef.current.length === 0)) {
      lastSaveRef.current = currentText;
      versionIdRef.current += 1;
      const newVersion = {
        id: versionIdRef.current,
        timestamp: new Date(),
        preview: currentText.slice(0, 80) + (currentText.length > 80 ? '...' : ''),
        state: editorState
      };
      setVersions(prev => [newVersion, ...prev].slice(0, 20)); // Keep last 20 versions
    }
  }, [editorState]);

  const restoreVersion = useCallback((id: number) => {
    const version = versions.find(v => v.id === id);
    if (version) {
      setEditorState(version.state);
    }
  }, [versions]);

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
    // Remove any existing color styles first
    let newState = editorState;
    const currentStyles = newState.getCurrentInlineStyle();
    currentStyles.forEach(style => {
      if (style && style.startsWith('COLOR-')) {
        newState = RichUtils.toggleInlineStyle(newState, style.toString());
      }
    });
    // Apply new color style
    newState = RichUtils.toggleInlineStyle(newState, `COLOR-${color.replace('#', '')}`);
    setEditorState(newState);
  }, [editorState]);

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
    
    // Trigger pagination refresh after content is inserted
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('editor-content-changed'));
    }, 50);
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('editor-content-changed'));
    }, 200);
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
    
    // Trigger pagination refresh after content is replaced
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('editor-content-changed'));
    }, 50);
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent('editor-content-changed'));
    }, 200);
  }, [editorState]);

  const insertLink = useCallback((url: string) => {
    const selection = editorState.getSelection();
    if (selection.isCollapsed()) {
      // No text selected, insert the URL as text with link
      const contentState = editorState.getCurrentContent();
      const contentStateWithEntity = contentState.createEntity('LINK', 'MUTABLE', { url });
      const entityKey = contentStateWithEntity.getLastCreatedEntityKey();
      const newContentState = Modifier.insertText(
        contentStateWithEntity,
        selection,
        url,
        undefined,
        entityKey
      );
      const newEditorState = EditorState.push(editorState, newContentState, 'insert-characters');
      setEditorState(newEditorState);
    } else {
      // Text is selected, wrap it with link
      const contentState = editorState.getCurrentContent();
      const contentStateWithEntity = contentState.createEntity('LINK', 'MUTABLE', { url });
      const entityKey = contentStateWithEntity.getLastCreatedEntityKey();
      const newEditorState = RichUtils.toggleLink(
        EditorState.push(editorState, contentStateWithEntity, 'apply-entity'),
        selection,
        entityKey
      );
      setEditorState(newEditorState);
    }
  }, [editorState]);

  const insertImage = useCallback((url: string) => {
    const contentState = editorState.getCurrentContent();
    const contentStateWithEntity = contentState.createEntity('IMAGE', 'IMMUTABLE', { src: url });
    const entityKey = contentStateWithEntity.getLastCreatedEntityKey();
    const newEditorState = AtomicBlockUtils.insertAtomicBlock(
      EditorState.push(editorState, contentStateWithEntity, 'apply-entity'),
      entityKey,
      ' '
    );
    setEditorState(newEditorState);
  }, [editorState]);

  const insertTable = useCallback((rows: number, cols: number) => {
    // Create a simple markdown-style table
    const headerRow = '| ' + Array(cols).fill('Header').map((h, i) => `${h} ${i + 1}`).join(' | ') + ' |';
    const separatorRow = '| ' + Array(cols).fill('---').join(' | ') + ' |';
    const dataRows = Array(rows - 1).fill(null).map((_, rowIdx) => 
      '| ' + Array(cols).fill('Cell').map((c, colIdx) => `${c} ${rowIdx + 1}-${colIdx + 1}`).join(' | ') + ' |'
    );
    
    const tableText = [headerRow, separatorRow, ...dataRows].join('\n');
    
    // Insert the table as text
    let currentContent = editorState.getCurrentContent();
    let selection = editorState.getSelection();
    
    currentContent = Modifier.insertText(currentContent, selection, tableText);
    const newEditorState = EditorState.push(editorState, currentContent, 'insert-characters');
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
        insertLink,
        insertImage,
        insertTable,
        undo,
        redo,
        addToChat: handleAddToChat,
        suggestion,
        setSuggestion,
        autocompleteMode,
        setAutocompleteMode,
        viewMode,
        setViewMode,
        versions,
        restoreVersion,
        spellCheckEnabled,
        setSpellCheckEnabled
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