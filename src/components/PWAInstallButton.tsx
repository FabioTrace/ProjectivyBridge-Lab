import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-1.5 rounded-md border border-[#38bdf8]/40 bg-[#16202e] px-3 py-1.5 text-xs font-semibold text-[#38bdf8] transition hover:bg-[#1e2d40] whitespace-nowrap shrink-0"
      >
        <Download className="h-3.5 w-3.5" />
        Instalar app
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#263549] bg-[#16202e] px-3 py-1.5 text-xs font-medium text-[#cbd5e1] transition hover:text-white whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5" />
          Instalar no iOS
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
            <div className="w-full max-w-sm rounded-xl border border-[#263549] bg-[#111926] p-5 shadow-xl">
              <h3 className="text-sm font-semibold text-white">Instalar no iPhone / iPad</h3>
              <p className="mt-2 text-xs leading-relaxed text-[#cbd5e1]">
                1. Toque no botão <strong>Compartilhar</strong> na barra do Safari.
                <br />
                2. Selecione <strong>Adicionar à Tela de Início</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full rounded-md border border-[#263549] bg-[#1e2b3d] py-1.5 text-xs font-semibold text-white hover:bg-[#293a52]"
              >
                Fechar
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
