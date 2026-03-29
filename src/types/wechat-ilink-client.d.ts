// Type declarations for wechat-ilink-client
// Since the package doesn't provide TypeScript declarations, we define them here

declare module "wechat-ilink-client" {
  export enum MessageType {
    USER = "user",
    SYSTEM = "system",
  }

  export enum MessageItemType {
    TEXT = "text",
    IMAGE = "image",
    VOICE = "voice",
    FILE = "file",
    VIDEO = "video",
  }

  export interface TextItem {
    text?: string;
  }

  export interface ImageItem {
    mid_size?: string;
  }

  export interface VoiceItem {
    playtime?: number;
    text?: string;
  }

  export interface FileItem {
    file_name?: string;
    len?: number;
  }

  export interface VideoItem {
    play_length?: number;
  }

  export interface MessageItem {
    type: MessageItemType;
    text_item?: TextItem;
    image_item?: ImageItem;
    voice_item?: VoiceItem;
    file_item?: FileItem;
    video_item?: VideoItem;
  }

  export interface WeixinMessage {
    message_type: MessageType;
    from_user_id?: string;
    context_token?: string;
    item_list?: MessageItem[];
  }

  export interface LoginResult {
    connected: boolean;
    botToken?: string;
    accountId?: string;
    baseUrl?: string;
    userId?: string;
    message?: string;
  }

  export interface LoginOptions {
    timeoutMs?: number;
    botType?: string;
    maxRefreshes?: number;
    onQRCode?: (url: string) => void;
    onStatus?: (status: string) => void;
  }

  export interface ClientOptions {
    accountId?: string;
    token?: string;
    baseUrl?: string;
  }

  export interface SyncBufHandlers {
    loadSyncBuf?: () => string | undefined;
    saveSyncBuf?: (buf: string) => void;
  }

  export interface ConfigResult {
    context_token?: string;
  }

  export class WeChatClient {
    constructor(options?: ClientOptions);
    
    login(options: LoginOptions): Promise<LoginResult>;
    start(handlers?: SyncBufHandlers): Promise<void>;
    stop(): void;
    
    on(event: "message", handler: (msg: WeixinMessage) => void): void;
    on(event: "error", handler: (err: Error) => void): void;
    on(event: "sessionExpired", handler: () => void): void;
    
    sendText(target: string, text: string, contextToken?: string): Promise<void>;
    getConfig(target: string): Promise<ConfigResult>;
    getTypingTicket(target: string, contextToken?: string): Promise<string | null>;
    sendTyping(target: string, ticket: string, status: "typing" | "cancel"): Promise<void>;
  }

  export function normalizeAccountId(accountId: string): string;
}
