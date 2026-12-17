
'use client';

import React from 'react';
import { AuthProvider } from '@/hooks/use-auth';
import { StudentDataProvider } from '@/hooks/use-student-data';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ErrorLogProvider } from '@/hooks/use-error-log'; // Added ErrorLogProvider
import AppBrowserEffects from '@/components/AppBrowserEffects';
import PasscodeGate from '@/components/PasscodeGate';
import StorageNamesGate from '@/components/StorageNamesGate';
// Import other providers as needed, e.g., ThemeProvider if you add theme switching

interface AppProvidersProps {
  children: React.ReactNode;
}

export default function AppProviders({ children }: AppProvidersProps) {
  return (
    // Before anything reads storage: moves data stored under the pre-5.9.4 names (storage-name-migration.ts).
    <StorageNamesGate>
      <ErrorLogProvider> {/* ErrorLogProvider now wraps AuthProvider */}
        {/* Uncaught error logging, theme status-bar/tab sync, and Chromium zoom rect detection. */}
        <AppBrowserEffects />
        <AuthProvider>
          {/* With passcode protection on, nothing reads the student data until the passcode is entered. */}
          <PasscodeGate>
            <StudentDataProvider>
              <TooltipProvider delayDuration={300}>
                {children}
              </TooltipProvider>
            </StudentDataProvider>
          </PasscodeGate>
        </AuthProvider>
      </ErrorLogProvider>
    </StorageNamesGate>
  );
}
