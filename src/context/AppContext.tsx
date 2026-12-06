"use client";

import { DeckDraft } from "@/types/deckCard";
import React, { createContext, useContext, useState, ReactNode } from "react";

// コンテキストの型定義
type AppContextType = {
  draft: DeckDraft | null;
  setDraft: (draft: DeckDraft | null) => void;
};

// 初期値を設定
const AppContext = createContext<AppContextType | undefined>(undefined);

// カスタムフック
export const useAppContext = (): AppContextType => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error("useAppContext must be used within an AppProvider");
  }
  return context;
};

// プロバイダーコンポーネント
export const AppProvider = ({ children }: { children: ReactNode }) => {
  const [draft, setDraft] = useState<DeckDraft | null>(null);

  return (
    <AppContext.Provider value={{ draft, setDraft }}>
      {children}
    </AppContext.Provider>
  );
};
