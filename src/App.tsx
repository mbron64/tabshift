import React, { useState, useCallback, useRef, useEffect, useContext, useImperativeHandle, forwardRef } from 'react';
import styled from '@emotion/styled';
import TextEditor, { EditorContext } from './components/TextEditor.tsx';
import OpenAI from 'openai';
import mammoth from 'mammoth';

const AppContainer = styled.div`
  display: flex;
  flex-direction: column;
  height: 100vh;
  background-color: #f8f9fa;
`;

const Header = styled.header`
  background-color: #ffffff;
  padding: 0.5rem;
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
  display: flex;
  align-items: center;
  justify-content: space-between;
  position: relative;
  z-index: 2;
`;

const HeaderTitle = styled.h1`
  margin: 0;
  margin-right: 1rem;
  font-family: 'Space Grotesk', sans-serif;
  font-weight: 700;
  font-size: 1.5rem;
  letter-spacing: -0.5px;
  background: linear-gradient(120deg, #2196F3, #1565C0);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  text-shadow: 0px 2px 4px rgba(33, 150, 243, 0.1);
`;

const ResizeHandle = styled.div`
  width: 5px;
  height: 100%;
  cursor: col-resize;
  background-color: transparent;
  transition: background-color 0.2s;
  position: absolute;
  top: 0;
  z-index: 3;

  &:hover {
    background-color: rgba(33, 150, 243, 0.2);
  }

  &:active {
    background-color: rgba(33, 150, 243, 0.4);
  }
`;

const MainContent = styled.div<{ 
  isPanelOpen: boolean; 
  isSourcesOpen: boolean;
}>`
  flex: 1;
  display: flex;
  overflow: hidden;
  position: relative;
  gap: 0;
`;

interface EditorContainerProps {
  isPanelOpen: boolean;
  rightPanelWidth: number;
  isSourcesOpen: boolean;
  leftPanelWidth: number;
}

const EditorContainer = styled.main<EditorContainerProps>`
  flex: 1;
  display: flex;
  justify-content: center;
  padding: 2rem;
  overflow-y: scroll;
  position: relative;
  -ms-overflow-style: none;  /* IE and Edge */
  scrollbar-width: none;  /* Firefox */
  transition: margin 0.5s cubic-bezier(0.4, 0, 0.2, 1);
  margin-right: ${props => props.isPanelOpen ? `${-props.rightPanelWidth / 2}px` : '0'};
  margin-left: ${props => props.isSourcesOpen ? `${-props.leftPanelWidth / 2}px` : '0'};
  
  &::-webkit-scrollbar {
    display: none;  /* Chrome, Safari and Opera */
  }

  &::before,
  &::after {
    content: '';
    position: fixed;
    width: 3px;
    top: 64px; /* Match header height */
    bottom: 0;
    background: linear-gradient(to bottom, #2196F3, #1565C0);
    opacity: 0;
    transition: opacity 0.2s ease;
    pointer-events: none;
  }

  &::before {
    left: 0;
    transform-origin: left;
  }

  &::after {
    right: 0;
    transform-origin: right;
  }

  &:not([data-scroll='top']) {
    &::before, &::after {
      opacity: 0.15;
    }
  }
`;

const PAGE_HEIGHT = 1056; // Standard US Letter page height in pixels (11 inches at 96 DPI)
const PAGE_PADDING = 40;
const PAGE_GAP = 24; // Gap between pages
const CONTENT_HEIGHT = PAGE_HEIGHT - (PAGE_PADDING * 2); // Usable content area per page

const EditorWrapper = styled.div`
  width: 100%;
  max-width: 800px;
  position: relative;
`;

const PagesContainer = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 100%;
  position: relative;
`;

// Page background - visual page with shadow
const PageBackground = styled.div<{ pageIndex: number }>`
  position: absolute;
  left: 0;
  right: 0;
  top: ${props => props.pageIndex * (PAGE_HEIGHT + PAGE_GAP)}px;
  width: 100%;
  height: ${PAGE_HEIGHT}px;
  background: white;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12), 0 0 1px rgba(0, 0, 0, 0.08);
  border-radius: 2px;
  pointer-events: none;
  z-index: 0;
`;

// Page number displayed at bottom center of each page
const PageNumber = styled.div`
  position: absolute;
  left: 50%;
  bottom: 8px;
  transform: translateX(-50%);
  font-size: 12px;
  color: #999;
  font-family: 'Space Grotesk', sans-serif;
  pointer-events: none;
  z-index: 3;
`;

// Content wrapper with padding
const PageContentWrapper = styled.div`
  padding: ${PAGE_PADDING}px;
  min-height: ${CONTENT_HEIGHT}px;
  position: relative;
  
  /* Ensure blocks don't break in the middle */
  & .public-DraftStyleDefault-block {
    break-inside: avoid;
  }
`;

// Content layer that flows over the page backgrounds
const EditorContentLayer = styled.div`
  position: relative;
  z-index: 1;
  width: 100%;
`;

// Multi-page editor wrapper - pages are backgrounds, content flows over them
const MultiPageEditor: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const contentRef = useRef<HTMLDivElement>(null);
  const [pageCount, setPageCount] = useState(1);
  
  // Calculate pages needed based on content height
  const calculatePageBreaks = useCallback(() => {
    if (!contentRef.current) return;
    
    // Measure content height (including padding)
    const contentHeight = contentRef.current.scrollHeight;
    
    // Each page holds PAGE_HEIGHT worth of content
    const pagesNeeded = Math.max(1, Math.ceil(contentHeight / PAGE_HEIGHT));
    
    setPageCount(pagesNeeded);
  }, []);
  
  // Set up observers and recalculate on changes
  useEffect(() => {
    let timeoutId: NodeJS.Timeout;
    let quickCheckCount = 10;
    
    const debouncedCalculate = () => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(calculatePageBreaks, 20);
    };
    
    const immediateCalculate = () => {
      calculatePageBreaks();
      quickCheckCount = 10;
    };
    
    immediateCalculate();
    setTimeout(immediateCalculate, 50);
    setTimeout(immediateCalculate, 100);
    setTimeout(immediateCalculate, 200);
    
    const observer = new MutationObserver((mutations) => {
      const isStyleChange = mutations.every(m => 
        m.type === 'attributes' && m.attributeName === 'style'
      );
      if (!isStyleChange) {
        immediateCalculate();
        setTimeout(immediateCalculate, 50);
      }
    });
    
    if (contentRef.current) {
      observer.observe(contentRef.current, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true
      });
    }
    
    const editorRoot = document.querySelector('.DraftEditor-root');
    if (editorRoot) {
      observer.observe(editorRoot, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true
      });
    }
    
    window.addEventListener('resize', debouncedCalculate);
    
    const interval = setInterval(() => {
      if (quickCheckCount > 0) {
        calculatePageBreaks();
        quickCheckCount--;
      }
    }, 100);
    
    return () => {
      clearTimeout(timeoutId);
      observer.disconnect();
      window.removeEventListener('resize', debouncedCalculate);
      clearInterval(interval);
    };
  }, [calculatePageBreaks]);

  const totalHeight = pageCount * PAGE_HEIGHT + (pageCount - 1) * PAGE_GAP;

  return (
    <EditorWrapper>
      <PagesContainer style={{ minHeight: totalHeight }}>
        {/* Page backgrounds */}
        {Array.from({ length: pageCount }, (_, i) => (
          <PageBackground key={`page-bg-${i}`} pageIndex={i} />
        ))}
        
        {/* Page numbers */}
        {Array.from({ length: pageCount }, (_, i) => (
          <PageNumber key={`page-num-${i}`} style={{ 
            position: 'absolute',
            top: i * (PAGE_HEIGHT + PAGE_GAP) + PAGE_HEIGHT - 28,
            left: '50%',
            transform: 'translateX(-50%)'
          }}>
            {i + 1}
          </PageNumber>
        ))}
        
        {/* Single editor content layer */}
        <EditorContentLayer>
          <PageContentWrapper ref={contentRef}>
            {children}
          </PageContentWrapper>
        </EditorContentLayer>
      </PagesContainer>
    </EditorWrapper>
  );
};

const SidePanel = styled.div<{ isOpen: boolean; width: number; isResizing: boolean }>`
  width: ${props => props.isOpen ? `${props.width}px` : '0'};
  background-color: #ffffff;
  border-left: ${props => props.isOpen ? '1px solid #e0e0e0' : 'none'};
  overflow-y: auto;
  position: relative;
  z-index: 1;
  padding: ${props => props.isOpen ? '1rem' : '0'};
  transition: ${props => props.isOpen && props.isResizing ? 'none' : 'all 0.5s cubic-bezier(0.4, 0, 0.2, 1)'};
  
  &::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 6px;
    background: linear-gradient(90deg, #2196F3, #1565C0, #2196F3);
    opacity: ${props => props.isOpen ? 1 : 0};
    transition: opacity 0.5s cubic-bezier(0.4, 0, 0.2, 1);
    cursor: pointer;
  }

  &::after {
    content: '>';
    position: absolute;
    top: -3px;
    left: 4px;
    color: white;
    font-size: 12px;
    font-weight: bold;
    opacity: ${props => props.isOpen ? 1 : 0};
    transform: rotate(90deg);
    transition: opacity 0.5s cubic-bezier(0.4, 0, 0.2, 1);
    pointer-events: none;
    z-index: 2;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  }
  
  &::-webkit-scrollbar {
    width: 8px;
    background: transparent;
  }
  
  &::-webkit-scrollbar-thumb {
    background-color: rgba(0, 0, 0, 0.2);
    border-radius: 4px;
  }
  
  &:not(:hover)::-webkit-scrollbar-thumb {
    background: transparent;
  }
  
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
  
  &:hover {
    scrollbar-color: rgba(0, 0, 0, 0.2) transparent;
  }
`;

const SourcesPanel = styled.div<{ isOpen: boolean; width: number; isResizing: boolean }>`
  width: ${props => props.isOpen ? `${props.width}px` : '0'};
  background-color: #ffffff;
  border-right: ${props => props.isOpen ? '1px solid #e0e0e0' : 'none'};
  overflow-y: auto;
  position: relative;
  z-index: 1;
  padding: ${props => props.isOpen ? '0' : '0'};
  transition: ${props => props.isOpen && props.isResizing ? 'none' : 'all 0.5s cubic-bezier(0.4, 0, 0.2, 1)'};
  display: flex;
  flex-direction: column;
  
  &::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 6px;
    background: linear-gradient(90deg, #2196F3, #1565C0, #2196F3);
    opacity: ${props => props.isOpen ? 1 : 0};
    transition: opacity 0.5s cubic-bezier(0.4, 0, 0.2, 1);
    cursor: pointer;
  }

  &::after {
    content: '>';
    position: absolute;
    top: -3px;
    left: 4px;
    color: white;
    font-size: 12px;
    font-weight: bold;
    opacity: ${props => props.isOpen ? 1 : 0};
    transform: rotate(90deg);
    transition: opacity 0.5s cubic-bezier(0.4, 0, 0.2, 1);
    pointer-events: none;
    z-index: 2;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  }
  
  &::-webkit-scrollbar {
    width: 8px;
    background: transparent;
  }
  
  &::-webkit-scrollbar-thumb {
    background-color: #D1D1D1;
    border-radius: 4px;
  }

  &::-webkit-scrollbar-track {
    background-color: #F5F5F5;
  }
`;

const ChatContainer = styled.div`
  display: flex;
  flex-direction: column;
  height: 100%;
  background-color: #FFFFFF;
  color: #2C2C2C;

  &[data-has-messages="false"] {
    flex-direction: column-reverse;
  }
`;

const ChatMessages = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  font-size: 14px;

  &::-webkit-scrollbar {
    width: 8px;
    background: transparent;
  }
  
  &::-webkit-scrollbar-thumb {
    background-color: #D1D1D1;
    border-radius: 4px;
  }

  &::-webkit-scrollbar-track {
    background-color: #F5F5F5;
  }
`;

interface MessageContainerProps {
  isUser: boolean;
}

interface MessageProps {
  isUser: boolean;
}

const MessageContainer = styled.div<MessageContainerProps>`
  display: flex;
  flex-direction: column;
  gap: 0;
  margin-bottom: 0.5rem;
`;

const Message = styled.div<MessageProps>`
  padding: 0.8rem 1rem;
  background-color: ${props => props.isUser ? '#F8F9FA' : 'transparent'};
  border-radius: 4px;
  color: #2C2C2C;
  line-height: 1.5;
  border: ${props => props.isUser ? '1px solid #E5E5E5' : 'none'};
  white-space: pre-wrap;
  margin-bottom: -4px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  position: relative;
  user-select: text;
`;

const MessageActions = styled.div`
  display: flex;
  justify-content: flex-start;
  gap: 0.5rem;
  margin-top: 0;
  opacity: 0.8;
  padding: 4px 8px;
  
  &:hover {
    opacity: 1;
  }
`;

const ActionButton = styled.button`
  background: none;
  border: none;
  color: #2196F3;
  font-size: 12px;
  padding: 2px 4px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  transition: color 0.2s ease;
  font-weight: 500;

  &:hover {
    color: #1565C0;
  }

  &:focus {
    outline: none;
  }

  &:not(:last-child)::after {
    content: "•";
    margin-left: 0.5rem;
    margin-right: 0.5rem;
    color: #E5E5E5;
    font-weight: normal;
  }
`;

const ChatInputContainer = styled.div<{ hasMessages: boolean; isDragOver?: boolean }>`
  padding: 0.5rem;
  position: relative;
  background-color: ${props => props.isDragOver ? 'rgba(33, 150, 243, 0.08)' : '#FFFFFF'};
  border-top: ${props => props.isDragOver ? 'none' : (props.hasMessages ? '1px solid #E5E5E5' : 'none')};
  border-bottom: ${props => props.isDragOver ? 'none' : (!props.hasMessages ? '1px solid #E5E5E5' : 'none')};
  border: ${props => props.isDragOver ? '2px dashed #2196F3' : 'none'};
  border-radius: ${props => props.isDragOver ? '8px' : '0'};
  margin: ${props => props.isDragOver ? '4px' : '0'};
  transition: all 0.15s ease;
`;

const DropZoneOverlay = styled.div<{ isVisible: boolean }>`
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(33, 150, 243, 0.1);
  border: 2px dashed #2196F3;
  border-radius: 8px;
  display: ${props => props.isVisible ? 'flex' : 'none'};
  align-items: center;
  justify-content: center;
  z-index: 10;
  pointer-events: none;
`;

const DropZoneText = styled.div`
  background: #2196F3;
  color: white;
  padding: 8px 16px;
  border-radius: 4px;
  font-size: 14px;
  font-weight: 500;
`;

const ChatInputFooter = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 8px;
  padding: 0 4px;
`;

const ModelSelector = styled.select`
  padding: 4px 8px;
  border: none;
  background-color: transparent;
  color: #2C2C2C;
  font-size: 12px;
  cursor: pointer;
  outline: none;
  appearance: none;
  -webkit-appearance: none;
  padding-right: 16px;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath fill='%23757575' d='M0 0l5 6 5-6z'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 0 center;
  
  &:hover {
    color: #000;
  }
`;

const ModelLabel = styled.span`
  font-size: 11px;
  color: #757575;
  margin-right: 6px;
`;

const ChatInput = styled.textarea`
  width: 100%;
  padding: 0.8rem 1rem;
  border: 1px solid #E5E5E5;
  border-radius: 4px;
  resize: none;
  font-family: inherit;
  font-size: 14px;
  line-height: 1.5;
  min-height: 60px;
  max-height: 150px;
  overflow-y: auto;
  background-color: #FFFFFF;
  color: #2C2C2C;
  className: ChatInput;

  &:focus {
    outline: none;
    border-color: #2196F3;
  }

  &::placeholder {
    color: #757575;
  }
`;

const DocumentHeader = styled.div`
  padding: 1rem;
  border-bottom: 1px solid #E5E5E5;
  background-color: #FFFFFF;
`;

const UploadZone = styled.div<{ isDragging: boolean }>`
  border: 2px dashed ${props => props.isDragging ? '#2196F3' : '#E5E5E5'};
  border-radius: 4px;
  padding: 1.5rem;
  margin: 1rem;
  text-align: center;
  transition: all 0.2s ease;
  background-color: ${props => props.isDragging ? 'rgba(33, 150, 243, 0.05)' : '#FFFFFF'};
  cursor: pointer;

  &:hover {
    border-color: #2196F3;
    background-color: rgba(33, 150, 243, 0.05);
  }
`;

const UploadText = styled.p`
  color: #757575;
  font-size: 14px;
  margin: 0.5rem 0;
`;

const FileViewerContainer = styled.div`
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
`;

const FileList = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 0.5rem;

  &::-webkit-scrollbar {
    width: 8px;
    background: transparent;
  }
  
  &::-webkit-scrollbar-thumb {
    background-color: #D1D1D1;
    border-radius: 4px;
  }

  &::-webkit-scrollbar-track {
    background-color: #F5F5F5;
  }
`;

const FileItem = styled.div<{ isAttached?: boolean }>`
  padding: 0.5rem;
  padding-right: 28px;
  border-radius: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  transition: all 0.2s ease;
  position: relative;
  background-color: ${props => props.isAttached ? 'rgba(76, 175, 80, 0.1)' : 'transparent'};
  border: 1px solid ${props => props.isAttached ? 'rgba(76, 175, 80, 0.3)' : 'transparent'};

  &:hover {
    background-color: ${props => props.isAttached ? 'rgba(76, 175, 80, 0.15)' : 'rgba(33, 150, 243, 0.05)'};
  }

  .delete-file-btn {
    background: none;
    border: none;
    color: #999;
    font-size: 16px;
    padding: 2px 6px;
    cursor: pointer;
    display: flex;
    align-items: center;
    opacity: 0;
    transition: opacity 0.2s ease;
    position: absolute;
    right: 4px;
    top: 50%;
    transform: translateY(-50%);

    &:hover {
      opacity: 1;
      color: #666;
    }
  }

  &:hover .delete-file-btn {
    opacity: 0.6;
  }
`;

const FileIcon = styled.div`
  width: 16px;
  height: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #757575;
  font-size: 16px;
`;

const FileName = styled.span`
  font-size: 13px;
  color: #2C2C2C;
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
`;

const UploadSection = styled.div`
  border-top: 1px solid #E5E5E5;
  padding: 1rem;
  background-color: #FFFFFF;
  margin-top: auto;
`;

const BUTTON_BASE_WIDTH = 240;

const SourcesToggleTab = styled.button<{ isOpen: boolean; width: number }>`
  position: absolute;
  left: 0;
  top: 100%;
  background: linear-gradient(120deg, #2196F3, #1565C0);
  color: ${props => props.isOpen ? 'transparent' : 'white'};
  border: none;
  border-radius: ${props => props.isOpen ? '0' : '0 0 12px 0'};
  padding: ${props => props.isOpen ? '0' : '6px 24px'};
  width: ${props => props.isOpen ? `${props.width}px` : `${BUTTON_BASE_WIDTH}px`};
  height: ${props => props.isOpen ? '6px' : '32px'};
  font-family: 'Space Grotesk', sans-serif;
  font-weight: 600;
  font-size: 13px;
  letter-spacing: -0.3px;
  cursor: pointer;
  z-index: 10;
  box-shadow: ${props => props.isOpen ? 'none' : '0 2px 4px rgba(33, 150, 243, 0.2)'};
  transform-origin: top left;
  transition: all 0.5s cubic-bezier(0.4, 0, 0.2, 1);
  overflow: hidden;

  &:hover {
    background: linear-gradient(120deg, #1E88E5, #0D47A1);
    transform: ${props => props.isOpen ? 'none' : 'translateY(-1px)'};
  }
`;

const AIToggleTab = styled.button<{ isOpen: boolean; width: number }>`
  position: absolute;
  right: 0;
  top: 100%;
  background: linear-gradient(300deg, #2196F3, #1565C0);
  color: ${props => props.isOpen ? 'transparent' : 'white'};
  border: none;
  border-radius: ${props => props.isOpen ? '0' : '0 0 0 12px'};
  padding: ${props => props.isOpen ? '0' : '6px 24px'};
  width: ${props => props.isOpen ? `${props.width}px` : `${BUTTON_BASE_WIDTH}px`};
  height: ${props => props.isOpen ? '6px' : '32px'};
  font-family: 'Space Grotesk', sans-serif;
  font-weight: 600;
  font-size: 13px;
  letter-spacing: -0.3px;
  cursor: pointer;
  z-index: 10;
  box-shadow: ${props => props.isOpen ? 'none' : '0 2px 4px rgba(33, 150, 243, 0.2)'};
  transform-origin: top right;
  transition: all 0.5s cubic-bezier(0.4, 0, 0.2, 1);
  overflow: hidden;

  &:hover {
    background: linear-gradient(300deg, #1E88E5, #0D47A1);
    transform: ${props => props.isOpen ? 'none' : 'translateY(-1px)'};
  }
`;

const AttachedFilesList = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 0 0 4px 0;
  border-bottom: ${props => props.children ? '1px solid #E5E5E5' : 'none'};
`;

const AttachedFile = styled.div`
  display: flex;
  align-items: center;
  gap: 4px;
  background-color: #F8F9FA;
  border: 1px solid #E5E5E5;
  border-radius: 4px;
  padding: 2px 8px;
  font-size: 12px;
  max-width: 200px;

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  button {
    background: none;
    border: none;
    color: #666;
    font-size: 14px;
    padding: 0 0 0 4px;
    cursor: pointer;
    display: flex;
    align-items: center;
    opacity: 0.6;
    transition: opacity 0.2s ease;

    &:hover {
      opacity: 1;
    }
  }
`;

interface Document {
  id: string;
  name: string;
  size: string;
  lastModified: string;
  content?: string;
  type?: string;
}

interface ChatMessage {
  id: number;
  text: string;
  isUser: boolean;
  timestamp?: Date;
  isLoading?: boolean;
  attachments?: Array<{
    name: string;
    content: string;
    type: string;
  }>;
}

interface ChatInterfaceProps {
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  initialInputValue?: string;
  autoFocus?: boolean;
  onFilesCleared?: () => void;
  onFileAttached?: (fileName: string) => void;
  onFileRemoved?: (fileName: string) => void;
}

// Available AI models
const AI_MODELS = [
  { id: 'gpt-5-mini', name: 'GPT-5 Mini', contextWindow: 400000 },
  { id: 'gpt-5', name: 'GPT-5', contextWindow: 400000 },
  { id: 'gpt-5-nano', name: 'GPT-5 Nano', contextWindow: 400000 },
  { id: 'gpt-4.1', name: 'GPT-4.1', contextWindow: 1000000 },
  { id: 'gpt-4o', name: 'GPT-4o', contextWindow: 128000 },
  { id: 'gpt-4o-mini', name: 'GPT-4o Mini', contextWindow: 128000 },
] as const;

type AIModelId = typeof AI_MODELS[number]['id'];

// Update token limits (will be adjusted based on selected model)
const TOKEN_LIMIT = 400000; // Default TPM limit
const BUFFER_TOKENS = 40000; // 10% buffer for safety
const MAX_TOKENS_PER_REQUEST = 400000; // Default max context size
const TPM_WINDOW_MS = 60000; // 1 minute in milliseconds

interface TokenUsage {
  timestamp: number;
  tokens: number;
}

interface TokenizedMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  tokenCount: number;
}

// Rough token count estimation (4 characters ≈ 1 token)
const estimateTokenCount = (text: string): number => {
  return Math.ceil(text.length / 4);
};

const tokenizeMessage = (message: ChatMessage): TokenizedMessage => {
  return {
    role: message.isUser ? 'user' : 'assistant',
    content: message.text + (message.attachments 
      ? '\n\nAttached files:\n' + message.attachments.map(file => `${file.name}:\n${file.content}`).join('\n\n') 
      : ''),
    tokenCount: estimateTokenCount(message.text + (message.attachments 
      ? '\n\nAttached files:\n' + message.attachments.map(file => `${file.name}:\n${file.content}`).join('\n\n') 
      : ''))
  };
};

const ChatInterface = forwardRef<
  { 
    addFilesToMessage: (files: Array<{ name: string; content: string; type: string }>) => void;
    removeFileByName: (fileName: string) => void;
  },
  ChatInterfaceProps
>(({ messages, setMessages, initialInputValue = '', autoFocus = false, onFilesCleared, onFileAttached, onFileRemoved }, ref) => {
  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editingText, setEditingText] = useState('');
  const [inputHistory, setInputHistory] = useState<string[]>([]);
  const [currentHistoryIndex, setCurrentHistoryIndex] = useState(-1);
  const [attachedFiles, setAttachedFiles] = useState<Array<{
    name: string;
    content: string;
    type: string;
  }>>([]);
  const [selectedModel, setSelectedModel] = useState<AIModelId>('gpt-5-mini');
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const openai = useRef<OpenAI>();
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  const editorContext = useContext(EditorContext);
  const [selectedText, setSelectedText] = useState('');
  const [activeMessageId, setActiveMessageId] = useState<number | null>(null);
  const [tokenUsageHistory, setTokenUsageHistory] = useState<TokenUsage[]>([]);

  const addFilesToMessage = useCallback((files: Array<{ name: string; content: string; type: string }>) => {
    setAttachedFiles(prev => [...prev, ...files]);
  }, []);

  const removeFileByName = useCallback((fileName: string) => {
    setAttachedFiles(prev => prev.filter(f => f.name !== fileName));
  }, []);

  useImperativeHandle(ref, () => ({
    addFilesToMessage,
    removeFileByName
  }), [addFilesToMessage, removeFileByName]);

  useEffect(() => {
    if (initialInputValue) {
      setInputValue(prev => {
        const currentText = prev || '';
        const newText = initialInputValue.trim();
        return currentText ? `${currentText}\n${newText}` : newText;
      });
    }
  }, [initialInputValue]);

  useEffect(() => {
    if (autoFocus && chatInputRef.current) {
      chatInputRef.current.focus();
    }
  }, [autoFocus]);

  useEffect(() => {
    // Initialize OpenAI client
    const apiKey = process.env.REACT_APP_OPENAI_API_KEY;
    console.log('API Key available:', !!apiKey);
    console.log('API Key length:', apiKey?.length);
    
    if (apiKey) {
      try {
        openai.current = new OpenAI({
          apiKey: apiKey,
          dangerouslyAllowBrowser: true
        });
        console.log('OpenAI client initialized successfully');
      } catch (error) {
        console.error('Error initializing OpenAI client:', error);
        console.error('Error details:', JSON.stringify(error, null, 2));
      }
    } else {
      console.error('OpenAI API key not found in environment variables');
    }
  }, []);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // Add token tracking function
  const trackTokenUsage = useCallback((tokens: number) => {
    const now = Date.now();
    setTokenUsageHistory(prev => {
      // Remove entries older than 1 minute
      const recentUsage = prev.filter(usage => now - usage.timestamp < TPM_WINDOW_MS);
      return [...recentUsage, { timestamp: now, tokens }];
    });
  }, []);

  // Add function to check TPM limit
  const checkTPMLimit = useCallback((newTokens: number): boolean => {
    const now = Date.now();
    const recentTokens = tokenUsageHistory
      .filter(usage => now - usage.timestamp < TPM_WINDOW_MS)
      .reduce((sum, usage) => sum + usage.tokens, 0);
    
    return (recentTokens + newTokens) <= TOKEN_LIMIT;
  }, [tokenUsageHistory]);

  // Update pruneMessages function to be more sophisticated
  const pruneMessages = useCallback((messages: TokenizedMessage[], maxTokens: number): TokenizedMessage[] => {
    let totalTokens = messages.reduce((sum, msg) => sum + msg.tokenCount, 0);
    const prunedMessages: TokenizedMessage[] = [...messages];
    
    // If we're over the max tokens per request, we need to prune
    if (totalTokens > maxTokens) {
      // Always keep system message (first) and last 2 messages for context
      const systemMessage = prunedMessages[0];
      const recentMessages = prunedMessages.slice(-2);
      const middleMessages = prunedMessages.slice(1, -2);
      
      // Reset with just system and recent messages
      prunedMessages.length = 0;
      prunedMessages.push(systemMessage, ...recentMessages);
      totalTokens = prunedMessages.reduce((sum, msg) => sum + msg.tokenCount, 0);
      
      // If we still have room, add most recent middle messages that fit
      for (let i = middleMessages.length - 1; i >= 0; i--) {
        const msg = middleMessages[i];
        if (totalTokens + msg.tokenCount <= maxTokens) {
          prunedMessages.splice(1, 0, msg); // Insert after system message
          totalTokens += msg.tokenCount;
        } else {
          break;
        }
      }
    }
    
    return prunedMessages;
  }, []);

  // Update handleSubmit to include TPM checking
  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) {
      e.preventDefault();
    }
    
    const trimmedInput = inputValue.trim();
    if ((!trimmedInput && attachedFiles.length === 0) || isTyping) return;
    
    if (!openai.current) {
      console.error('OpenAI client not initialized');
      return;
    }

    // First, create a message without attachments
    const baseMessage: ChatMessage = {
      id: messages.length + 1,
      text: trimmedInput,
      isUser: true,
      timestamp: new Date()
    };

    // Try to add attachments if they fit within limits
    let finalMessage = baseMessage;
    let skippedAttachments: string[] = [];
    
    if (attachedFiles.length > 0) {
      const baseTokenCount = estimateTokenCount(trimmedInput);
      const availableTokens = MAX_TOKENS_PER_REQUEST - BUFFER_TOKENS - baseTokenCount;
      
      // Sort attachments by size (smallest first) to maximize what we can include
      const sortedAttachments = [...attachedFiles].sort((a, b) => 
        estimateTokenCount(a.content) - estimateTokenCount(b.content)
      );

      const fittingAttachments: Array<{
        name: string;
        content: string;
        type: string;
      }> = [];
      let currentTokens = baseTokenCount;

      const truncatedAttachments: string[] = [];
      
      for (const attachment of sortedAttachments) {
        const attachmentTokens = estimateTokenCount(`${attachment.name}:\n${attachment.content}`);
        const remainingTokens = availableTokens - currentTokens;
        
        if (attachmentTokens <= remainingTokens) {
          // File fits entirely
          fittingAttachments.push(attachment);
          currentTokens += attachmentTokens;
        } else if (remainingTokens > 1000) {
          // Truncate the file to fit remaining space (keep at least 1000 tokens worth)
          const headerTokens = estimateTokenCount(`${attachment.name}:\n`);
          const availableContentTokens = remainingTokens - headerTokens - 100; // 100 token buffer for truncation notice
          const maxContentChars = availableContentTokens * 4; // ~4 chars per token
          
          if (maxContentChars > 500) {
            const truncatedContent = attachment.content.substring(0, maxContentChars) + 
              `\n\n[... Content truncated. Original file was ${Math.round(attachment.content.length / 1000)}k characters ...]`;
            
            fittingAttachments.push({
              ...attachment,
              content: truncatedContent
            });
            truncatedAttachments.push(attachment.name);
            currentTokens = availableTokens; // We've used all available space
          } else {
            skippedAttachments.push(attachment.name);
          }
        } else {
          skippedAttachments.push(attachment.name);
        }
      }

      if (fittingAttachments.length > 0) {
        finalMessage = {
          ...baseMessage,
          attachments: fittingAttachments
        };
      }

      // Add notes about truncated or skipped files
      const notes: string[] = [];
      if (truncatedAttachments.length > 0) {
        notes.push(`Truncated to fit: ${truncatedAttachments.join(', ')}`);
      }
      if (skippedAttachments.length > 0) {
        notes.push(`Skipped (no space): ${skippedAttachments.join(', ')}`);
      }
      if (notes.length > 0) {
        finalMessage = {
          ...finalMessage,
          text: `${finalMessage.text}\n\nNote: ${notes.join('. ')}`
        };
      }
    }
    
    setMessages(prev => [...prev, finalMessage]);
    setInputValue('');
    // Keep attached files for continued conversation - user can manually remove if needed
    setIsTyping(true);

    try {
      // Prepare the conversation context with token management
      const systemMessage: TokenizedMessage = {
        role: 'system',
        content: 'You are a skilled writer and creative professional who can write any type of content...',
        tokenCount: estimateTokenCount('You are a skilled writer and creative professional who can write any type of content...')
      };

      // Tokenize recent messages
      const tokenizedMessages = messages.slice(-10).map(tokenizeMessage);
      const newUserMessage = tokenizeMessage(finalMessage);
      let contextMessages = [systemMessage, ...tokenizedMessages, newUserMessage];
      
      // Calculate total tokens for this request
      const totalTokens = contextMessages.reduce((sum, msg) => sum + msg.tokenCount, 0);
      
      // Prune messages if we exceed max tokens per request
      if (totalTokens > MAX_TOKENS_PER_REQUEST - BUFFER_TOKENS) {
        contextMessages = pruneMessages(contextMessages, MAX_TOKENS_PER_REQUEST - BUFFER_TOKENS);
      }

      console.log('Sending request to OpenAI...');
      console.log('Total tokens in request:', totalTokens);
      
      const completion = await openai.current.chat.completions.create({
        messages: contextMessages.map(({ role, content }) => ({ role, content })),
        model: selectedModel
      });

      // Track token usage
      trackTokenUsage(totalTokens);

      const aiMessage: ChatMessage = {
        id: messages.length + 2,
        text: completion.choices[0]?.message?.content || "I apologize, but I couldn't generate a response.",
        isUser: false,
        timestamp: new Date()
      };
      
      setMessages(prev => [...prev, aiMessage]);
    } catch (error) {
      console.error('Error calling OpenAI:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
      const aiMessage: ChatMessage = {
        id: messages.length + 2,
        text: `I apologize, but I encountered an error while processing your request: ${errorMessage}`,
        isUser: false,
        timestamp: new Date()
      };
      setMessages(prev => [...prev, aiMessage]);
    } finally {
      setIsTyping(false);
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  // Drag and drop handlers for receiving files from sources panel
  const handleChatDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.types.includes('application/json')) {
      setIsDragOver(true);
      e.dataTransfer.dropEffect = 'copy';
    }
  };

  const handleChatDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  };

  const handleChatDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    
    try {
      const data = e.dataTransfer.getData('application/json');
      if (data) {
        const file = JSON.parse(data);
        if (file.name && file.content) {
          setAttachedFiles(prev => {
            // Avoid duplicates
            if (prev.some(f => f.name === file.name)) {
              return prev;
            }
            // Notify parent about the attachment
            onFileAttached?.(file.name);
            return [...prev, file];
          });
        }
      }
    } catch (error) {
      console.error('Error handling drop:', error);
    }
  };

  const handleApply = (text: string, mode: 'direct' | 'edit' | 'insert') => {
    if (!editorContext) {
      console.error('Editor context not found');
      return;
    }

    try {
      if (mode === 'edit') {
        setIsEditing(true);
        setEditingText(text);
        if (editorRef.current) {
          editorRef.current.value = text;
          editorRef.current.focus();
        }
        return;
      }

      // Store reference to the editor element
      const editorElement = document.querySelector('.DraftEditor-root');
      if (editorElement) {
        (editorElement as HTMLElement).focus();
      }

      if (mode === 'insert') {
        editorContext.insertText(text);
      } else if (mode === 'direct') {
        editorContext.replaceText(text);
      }

      // Ensure editor stays focused after the operation
      setTimeout(() => {
        if (editorElement) {
          (editorElement as HTMLElement).focus();
        }
      }, 0);
    } catch (err) {
      console.error('Failed to apply text:', err);
    }
  };

  const handleEditSubmit = () => {
    if (editingText) {
      handleApply(editingText, 'direct');
      setIsEditing(false);
      setEditingText('');
    }
  };

  const handleUndo = () => {
    if (currentHistoryIndex >= 0) {
      const previousValue = inputHistory[currentHistoryIndex];
      setInputValue(previousValue);
      setCurrentHistoryIndex(prev => prev - 1);
    }
  };

  const handleRedo = () => {
    if (currentHistoryIndex < inputHistory.length - 1) {
      const nextValue = inputHistory[currentHistoryIndex + 1];
      setInputValue(nextValue);
      setCurrentHistoryIndex(prev => prev + 1);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.metaKey) { // Command key on Mac
      if (e.key === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      }
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const newValue = e.target.value;
    setInputHistory(prev => [...prev.slice(0, currentHistoryIndex + 1), inputValue]);
    setCurrentHistoryIndex(prev => prev + 1);
    setInputValue(newValue);
  };

  const handleTextSelection = (messageId: number) => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) {
      setSelectedText('');
      setActiveMessageId(null);
      return;
    }

    const text = selection.toString().trim();
    if (!text) {
      setSelectedText('');
      setActiveMessageId(null);
      return;
    }

    setSelectedText(text);
    setActiveMessageId(messageId);
  };

  const handleApplySelection = () => {
    if (selectedText && editorContext) {
      editorContext.insertText(selectedText);
      // Clear selection after applying
      window.getSelection()?.removeAllRanges();
      setSelectedText('');
      setActiveMessageId(null);
    }
  };

  const handleRemoveFile = (indexToRemove: number) => {
    const fileToRemove = attachedFiles[indexToRemove];
    setAttachedFiles(prev => prev.filter((_, index) => index !== indexToRemove));
    if (fileToRemove) {
      onFileRemoved?.(fileToRemove.name);
    }
  };

  return (
    <ChatContainer data-has-messages={messages.length > 0}>
      <ChatMessages>
        {messages.map(message => (
          <MessageContainer key={message.id} isUser={message.isUser}>
            <Message 
              isUser={message.isUser}
              onMouseUp={() => !message.isUser && handleTextSelection(message.id)}
            >
              {message.attachments && message.attachments.length > 0 && (
                <AttachedFilesList>
                  {message.attachments.map((file, index) => (
                    <AttachedFile key={index}>
                      <span>{file.name}</span>
                      <button 
                        type="button" 
                        onClick={() => handleRemoveFile(index)}
                        title="Remove file"
                      >
                        ×
                      </button>
                    </AttachedFile>
                  ))}
                </AttachedFilesList>
              )}
              {message.text}
            </Message>
            {!message.isUser && (
              <MessageActions>
                <ActionButton onClick={() => handleApply(message.text, 'insert')}>
                  Insert at cursor
                </ActionButton>
                <ActionButton 
                  onClick={handleApplySelection}
                  style={{ 
                    color: activeMessageId === message.id && selectedText ? '#1565C0' : '#2196F3',
                    fontWeight: activeMessageId === message.id && selectedText ? '600' : '500'
                  }}
                >
                  {activeMessageId === message.id && selectedText ? 'Apply Selection' : 'Highlight to select'}
                </ActionButton>
              </MessageActions>
            )}
          </MessageContainer>
        ))}
        {isTyping && (
          <MessageContainer isUser={false}>
            <Message isUser={false}>
              Thinking...
            </Message>
          </MessageContainer>
        )}
        <div ref={messagesEndRef} />
      </ChatMessages>
      <ChatInputContainer 
        hasMessages={messages.length > 0}
        isDragOver={isDragOver}
        onDragOver={handleChatDragOver}
        onDragLeave={handleChatDragLeave}
        onDrop={handleChatDrop}
      >
        {isDragOver && (
          <div style={{ 
            position: 'absolute', 
            top: '50%', 
            left: '50%', 
            transform: 'translate(-50%, -50%)',
            background: '#2196F3',
            color: 'white',
            padding: '8px 16px',
            borderRadius: '4px',
            fontSize: '13px',
            fontWeight: 500,
            zIndex: 10,
            pointerEvents: 'none'
          }}>
            📎 Drop file to attach
          </div>
        )}
        {isEditing ? (
          <form onSubmit={(e) => { e.preventDefault(); handleEditSubmit(); }}>
            <ChatInput
              ref={editorRef}
              value={editingText}
              onChange={(e) => setEditingText(e.target.value)}
              placeholder="Edit the text and press Enter to apply"
            />
            <div style={{ marginTop: '8px', display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <ActionButton onClick={() => setIsEditing(false)}>
                Cancel
              </ActionButton>
              <ActionButton onClick={handleEditSubmit}>
                Apply Changes
              </ActionButton>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSubmit}>
            {attachedFiles.length > 0 && (
              <AttachedFilesList>
                {attachedFiles.map((file, index) => (
                  <AttachedFile key={index}>
                    <span>{file.name}</span>
                    <button 
                      type="button" 
                      onClick={() => handleRemoveFile(index)}
                      title="Remove file"
                    >
                      ×
                    </button>
                  </AttachedFile>
                ))}
              </AttachedFilesList>
            )}
            <ChatInput
              ref={chatInputRef}
              className="ChatInput"
              value={inputValue}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              onKeyPress={handleKeyPress}
              placeholder="Ask anything (⌘L), @ to mention documents, ⇅ to select"
              disabled={isTyping}
            />
            <ChatInputFooter>
              <div style={{ display: 'flex', alignItems: 'center' }}>
                <ModelLabel>Model:</ModelLabel>
                <ModelSelector 
                  value={selectedModel} 
                  onChange={(e) => setSelectedModel(e.target.value as AIModelId)}
                >
                  {AI_MODELS.map(model => (
                    <option key={model.id} value={model.id}>
                      {model.name}
                    </option>
                  ))}
                </ModelSelector>
              </div>
              <span style={{ fontSize: '11px', color: '#757575' }}>
                {isTyping ? 'Thinking...' : 'Press Enter to send'}
              </span>
            </ChatInputFooter>
          </form>
        )}
      </ChatInputContainer>
    </ChatContainer>
  );
});

const DirectoryTree = styled.div`
  flex: 1;
  overflow-y: auto;
  padding: 0.5rem;
  font-size: 13px;
  color: #2C2C2C;

  &::-webkit-scrollbar {
    width: 8px;
    background: transparent;
  }
  
  &::-webkit-scrollbar-thumb {
    background-color: #D1D1D1;
    border-radius: 4px;
  }

  &::-webkit-scrollbar-track {
    background-color: #F5F5F5;
  }
`;

const DirectoryItem = styled.div<{ depth: number; isFolder?: boolean }>`
  padding: 4px 8px 4px ${props => props.depth * 16 + 8}px;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 6px;
  border-radius: 4px;
  user-select: none;

  &:hover {
    background-color: rgba(33, 150, 243, 0.05);
  }

  ${props => props.isFolder && `
    font-weight: 500;
  `}
`;

const FolderIcon = styled.span`
  color: #757575;
  font-size: 12px;
`;

const SelectFolderButton = styled.button`
  width: 100%;
  padding: 8px 12px;
  background: white;
  color: #2196F3;
  border: 2px solid #2196F3;
  border-radius: 4px;
  font-family: 'Space Grotesk', sans-serif;
  font-weight: 600;
  font-size: 13px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  transition: all 0.2s ease;

  &:hover {
    background: rgba(33, 150, 243, 0.05);
    transform: translateY(-1px);
  }

  &:active {
    transform: translateY(1px);
  }
`;

interface DirectoryEntry {
  name: string;
  type: 'file' | 'folder';
  children?: DirectoryEntry[];
}

const AddToChatButton = styled.button`
  background: #2196F3;
  border: none;
  color: white;
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 3px;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.2s ease;
  margin-left: auto;
  white-space: nowrap;

  &:hover {
    background: #1976D2;
  }
`;

const AttachedBadge = styled.button`
  background: #4CAF50;
  border: none;
  color: white;
  font-size: 10px;
  padding: 3px 8px;
  border-radius: 3px;
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 3px;
  cursor: pointer;
  transition: background 0.2s ease;

  &:hover {
    background: #388E3C;
  }
`;

const FileItemWrapper = styled.div<{ isDragging?: boolean }>`
  opacity: ${props => props.isDragging ? 0.5 : 1};
  cursor: grab;
  
  &:active {
    cursor: grabbing;
  }
  
  &:hover .add-to-chat-btn {
    opacity: 1;
  }
`;

const DocumentUploader: React.FC<{
  onAddToChat?: (files: Array<{ name: string; content: string; type: string }>) => void;
  onRemoveFromChat?: (fileName: string) => void;
  attachedFileNames?: string[];
}> = ({ onAddToChat, onRemoveFromChat, attachedFileNames = [] }) => {
  const [documents, setDocuments] = useState<Document[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [draggingDocId, setDraggingDocId] = useState<string | null>(null);
  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileDragStart = (e: React.DragEvent, doc: Document) => {
    setDraggingDocId(doc.id);
    e.dataTransfer.setData('application/json', JSON.stringify({
      name: doc.name,
      content: doc.content,
      type: doc.type || 'text/plain'
    }));
    e.dataTransfer.effectAllowed = 'copy';
  };

  const handleFileDragEnd = () => {
    setDraggingDocId(null);
  };

  const handleSelectFolder = async () => {
    try {
      // Create an input element for directory selection
      const input = document.createElement('input');
      input.type = 'file';
      input.webkitdirectory = true;
      
      input.onchange = (e) => {
        const files = Array.from((e.target as HTMLInputElement).files || []);
        const dirStructure: DirectoryEntry[] = [];
        const pathMap = new Map<string, DirectoryEntry>();

        files.forEach(file => {
          const parts = file.webkitRelativePath.split('/');
          let currentPath = '';
          
          parts.forEach((part, index) => {
            const isLast = index === parts.length - 1;
            currentPath = currentPath ? `${currentPath}/${part}` : part;
            
            if (!pathMap.has(currentPath)) {
              const entry: DirectoryEntry = {
                name: part,
                type: isLast ? 'file' : 'folder',
                children: isLast ? undefined : []
              };
              
              pathMap.set(currentPath, entry);
              
              if (index === 0) {
                dirStructure.push(entry);
              } else {
                const parentPath = parts.slice(0, index).join('/');
                const parent = pathMap.get(parentPath);
                if (parent && parent.children) {
                  parent.children.push(entry);
                }
              }
            }
          });
        });

        setDirectory(dirStructure);
      };

      input.click();
    } catch (error) {
      console.error('Error selecting folder:', error);
    }
  };

  const toggleFolder = (path: string) => {
    setExpandedFolders(prev => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const renderDirectoryItem = (item: DirectoryEntry, depth: number = 0, path: string = '') => {
    const currentPath = `${path}/${item.name}`;
    const isExpanded = expandedFolders.has(currentPath);

    return (
      <React.Fragment key={currentPath}>
        <DirectoryItem 
          depth={depth}
          isFolder={item.type === 'folder'}
          onClick={() => item.type === 'folder' && toggleFolder(currentPath)}
        >
          <FolderIcon>
            {item.type === 'folder' 
              ? (isExpanded ? '📂' : '📁')
              : item.name.endsWith('.tsx') 
                ? '📄'
                : item.name.endsWith('.html')
                  ? '🌐'
                  : '📄'}
          </FolderIcon>
          {item.name}
        </DirectoryItem>
        {item.type === 'folder' && isExpanded && item.children?.map(child =>
          renderDirectoryItem(child, depth + 1, currentPath)
        )}
      </React.Fragment>
    );
  };

  const handleFiles = async (files: FileList) => {
    for (const file of Array.from(files)) {
      try {
        let content: string;
        
        // Handle .docx files with mammoth
        if (file.name.endsWith('.docx') || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
          const arrayBuffer = await file.arrayBuffer();
          const result = await mammoth.extractRawText({ arrayBuffer });
          content = result.value;
          console.log(`Extracted ${content.length} characters from ${file.name}`);
        }
        // Handle .doc files (older Word format) - read as text attempt
        else if (file.name.endsWith('.doc')) {
          content = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = (e) => resolve(e.target?.result as string);
            reader.readAsText(file);
          });
        }
        // Handle text files
        else if (file.type.startsWith('text/') || 
                 file.name.endsWith('.txt') || 
                 file.name.endsWith('.md') ||
                 file.name.endsWith('.json') ||
                 file.name.endsWith('.csv')) {
          content = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = (e) => resolve(e.target?.result as string);
            reader.readAsText(file);
          });
        }
        // Handle PDF - just note that we can't read it properly yet
        else if (file.name.endsWith('.pdf')) {
          content = `[PDF file: ${file.name} - PDF text extraction not yet supported. Consider converting to .docx or .txt]`;
        }
        // Other files - read as base64 but warn about size
        else {
          content = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = (e) => resolve(e.target?.result as string);
            reader.readAsDataURL(file);
          });
        }

        const newDocument: Document = {
          id: Math.random().toString(36).substr(2, 9),
          name: file.name,
          size: formatFileSize(file.size),
          lastModified: new Date(file.lastModified).toLocaleDateString(),
          content: content,
          type: file.type
        };

        setDocuments(prev => [...prev, newDocument]);
      } catch (error) {
        console.error('Error reading file:', error);
      }
    }
    setIsDragging(false);
  };

  const handleAddToChat = (doc: Document) => {
    if (doc.content && onAddToChat) {
      onAddToChat([{
        name: doc.name,
        content: doc.content,
        type: doc.type || 'text/plain'
      }]);
    }
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    handleFiles(e.dataTransfer.files);
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      handleFiles(e.target.files);
    }
  };

  const handleUploadClick = () => {
    fileInputRef.current?.click();
  };

  const handleRemoveDocument = (docId: string, e: React.MouseEvent) => {
    e.stopPropagation(); // Prevent triggering the FileItem click
    setDocuments(prev => prev.filter(doc => doc.id !== docId));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Upload Section at the top */}
      <UploadSection style={{ borderTop: 'none', marginTop: 0 }}>
        <input
          type="file"
          ref={fileInputRef}
          style={{ display: 'none' }}
          onChange={handleFileInput}
          multiple
        />
        <UploadZone
          isDragging={isDragging}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={handleUploadClick}
        >
          <UploadText>Drop files here or click to upload</UploadText>
        </UploadZone>
      </UploadSection>

      {/* Select Folder Button */}
      <DocumentHeader style={{ borderTop: '1px solid #E5E5E5' }}>
        <SelectFolderButton onClick={handleSelectFolder}>
          📁 Select Folder
        </SelectFolderButton>
      </DocumentHeader>
      
      {/* Directory Tree Section */}
      <DirectoryTree>
        {directory.length > 0 ? (
          directory.map(item => renderDirectoryItem(item))
        ) : (
          <div style={{ padding: '1rem', color: '#757575', fontSize: '13px', textAlign: 'center' }}>
            No folder selected
          </div>
        )}
      </DirectoryTree>

      {/* File List Section */}
      {documents.length > 0 && (
        <FileViewerContainer>
          <div style={{ padding: '8px 12px', borderBottom: '1px solid #E5E5E5', fontSize: '12px', color: '#666' }}>
            📎 Uploaded Files ({documents.length})
          </div>
          <FileList>
            {documents.map(doc => {
              const isAttached = attachedFileNames.includes(doc.name);
              return (
                <FileItemWrapper 
                  key={doc.id}
                  isDragging={draggingDocId === doc.id}
                  draggable={!isAttached}
                  onDragStart={(e) => handleFileDragStart(e, doc)}
                  onDragEnd={handleFileDragEnd}
                >
                  <FileItem 
                    isAttached={isAttached}
                    onClick={() => !isAttached && handleAddToChat(doc)}
                    title={isAttached ? "Already attached to chat" : "Drag to chat or click to add"}
                    style={{ cursor: isAttached ? 'default' : 'grab' }}
                  >
                    <FileIcon>
                      {doc.name.endsWith('.tsx') 
                        ? '📄'
                        : doc.name.endsWith('.html')
                          ? '🌐'
                          : doc.name.endsWith('.docx') || doc.name.endsWith('.doc')
                            ? '📝'
                            : doc.name.endsWith('.pdf')
                              ? '📕'
                              : '📄'}
                    </FileIcon>
                    <FileName style={{ flex: 1 }}>{doc.name}</FileName>
                    {isAttached ? (
                      <AttachedBadge 
                        onClick={(e) => { 
                          e.stopPropagation(); 
                          onRemoveFromChat?.(doc.name); 
                        }}
                        title="Remove from chat (keeps file in uploads)"
                      >
                        ✓ Remove
                      </AttachedBadge>
                    ) : (
                      <AddToChatButton 
                        className="add-to-chat-btn"
                        onClick={(e) => { e.stopPropagation(); handleAddToChat(doc); }}
                      >
                        + Add to Chat
                      </AddToChatButton>
                    )}
                    <button
                      className="delete-file-btn"
                      onClick={(e) => handleRemoveDocument(doc.id, e)}
                      title="Delete from uploads"
                    >
                      ×
                    </button>
                  </FileItem>
                </FileItemWrapper>
              );
            })}
          </FileList>
        </FileViewerContainer>
      )}
    </div>
  );
};

const App: React.FC = () => {
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [isSourcesOpen, setIsSourcesOpen] = useState(false);
  const [rightPanelWidth, setRightPanelWidth] = useState(325);
  const [leftPanelWidth, setLeftPanelWidth] = useState(325);
  const [isResizing, setIsResizing] = useState(false);
  const editorContainerRef = useRef<HTMLDivElement>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInputValue, setChatInputValue] = useState('');
  const [attachedFileNames, setAttachedFileNames] = useState<string[]>([]);
  const chatInterfaceRef = useRef<{ 
    addFilesToMessage: (files: Array<{ name: string; content: string; type: string }>) => void;
    removeFileByName: (fileName: string) => void;
  }>(null);

  useEffect(() => {
    if (isPanelOpen) {
      // Use setTimeout to ensure the panel is fully opened before focusing
      setTimeout(() => {
        const chatInput = document.querySelector('.ChatInput') as HTMLTextAreaElement;
        if (chatInput) {
          chatInput.focus();
        }
      }, 100);
    }
  }, [isPanelOpen]);

  useEffect(() => {
    const container = editorContainerRef.current;
    if (!container) return;

    const handleScroll = () => {
      const scrollPercentage = (container.scrollTop / (container.scrollHeight - container.clientHeight)) * 100;
      const isAtTop = container.scrollTop <= 0;
      
      container.setAttribute('data-scroll', isAtTop ? 'top' : 'scrolling');
      container.style.setProperty('--scroll-percent', `${scrollPercentage}%`);
    };

    container.addEventListener('scroll', handleScroll);
    handleScroll(); // Initial check

    return () => container.removeEventListener('scroll', handleScroll);
  }, []);

  const handleRightResize = useCallback((e: MouseEvent) => {
    if (!isPanelOpen) return;
    const newWidth = window.innerWidth - e.clientX;
    if (newWidth >= 200 && newWidth <= 600) {
      setRightPanelWidth(newWidth);
    }
  }, [isPanelOpen]);

  const handleLeftResize = useCallback((e: MouseEvent) => {
    if (!isSourcesOpen) return;
    if (e.clientX >= 200 && e.clientX <= 600) {
      setLeftPanelWidth(e.clientX);
    }
  }, [isSourcesOpen]);

  const startResize = useCallback((handler: (e: MouseEvent) => void) => {
    setIsResizing(true);
    const onMouseMove = (e: MouseEvent) => {
      e.preventDefault();
      handler(e);
    };

    const onMouseUp = () => {
      setIsResizing(false);
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, []);

  const handleAIToggle = () => {
    setIsPanelOpen(!isPanelOpen);
  };

  const handleSourcesToggle = () => {
    setIsSourcesOpen(!isSourcesOpen);
  };

  const handleAddToChat = (text: string) => {
    // Open the panel first if it's not already open
    if (!isPanelOpen) {
      setIsPanelOpen(true);
    }
    
    // Simply pass the new text to be added
    setChatInputValue(text);
  };

  const handleAddFilesToChat = (files: Array<{ name: string; content: string; type: string }>) => {
    if (chatInterfaceRef.current?.addFilesToMessage) {
      chatInterfaceRef.current.addFilesToMessage(files);
      setAttachedFileNames(prev => [...prev, ...files.map(f => f.name)]);
      setIsPanelOpen(true);
    }
  };

  const handleRemoveFileFromChat = (fileName: string) => {
    if (chatInterfaceRef.current?.removeFileByName) {
      chatInterfaceRef.current.removeFileByName(fileName);
      setAttachedFileNames(prev => prev.filter(n => n !== fileName));
    }
  };

  return (
    <TextEditor.Provider onAddToChat={handleAddToChat}>
      <AppContainer>
        <Header>
          <HeaderTitle>TabShift</HeaderTitle>
          <TextEditor.Toolbar 
            onTogglePanel={handleAIToggle}
            isPanelOpen={isPanelOpen}
          />
          <SourcesToggleTab
            onClick={handleSourcesToggle}
            isOpen={isSourcesOpen}
            width={leftPanelWidth}
          >
            Toggle Sources Panel
          </SourcesToggleTab>
          <AIToggleTab
            onClick={handleAIToggle}
            isOpen={isPanelOpen}
            width={rightPanelWidth}
          >
            Toggle AI Panel
          </AIToggleTab>
        </Header>
        <MainContent isPanelOpen={isPanelOpen} isSourcesOpen={isSourcesOpen}>
          <SourcesPanel isOpen={isSourcesOpen} width={leftPanelWidth} isResizing={isResizing}>
            <DocumentUploader 
              onAddToChat={handleAddFilesToChat} 
              onRemoveFromChat={handleRemoveFileFromChat}
              attachedFileNames={attachedFileNames} 
            />
            {isSourcesOpen && (
              <ResizeHandle
                style={{ right: 0 }}
                onMouseDown={() => startResize(handleLeftResize)}
              />
            )}
          </SourcesPanel>
          <EditorContainer 
            ref={editorContainerRef} 
            isPanelOpen={isPanelOpen} 
            rightPanelWidth={rightPanelWidth}
            isSourcesOpen={isSourcesOpen}
            leftPanelWidth={leftPanelWidth}
          >
            <MultiPageEditor>
              <TextEditor.Content />
            </MultiPageEditor>
          </EditorContainer>
          <SidePanel isOpen={isPanelOpen} width={rightPanelWidth} isResizing={isResizing}>
            <ChatInterface 
              ref={chatInterfaceRef}
              messages={messages} 
              setMessages={setMessages}
              initialInputValue={chatInputValue}
              autoFocus={isPanelOpen}
              onFileAttached={(fileName) => setAttachedFileNames(prev => [...prev, fileName])}
              onFileRemoved={(fileName) => setAttachedFileNames(prev => prev.filter(n => n !== fileName))}
            />
            {isPanelOpen && (
              <ResizeHandle
                style={{ left: 0 }}
                onMouseDown={() => startResize(handleRightResize)}
              />
            )}
          </SidePanel>
        </MainContent>
      </AppContainer>
    </TextEditor.Provider>
  );
};

export default App;
