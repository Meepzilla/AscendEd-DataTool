
'use client';

import React, { Suspense } from 'react';
import { useStudentData } from '@/hooks/use-student-data';
import dynamic from 'next/dynamic';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardHeader, CardContent } from '@/components/ui/card';
import AppLoadingSkeleton from '@/components/layout/AppLoadingSkeleton';
import SingleTabGate from '@/components/SingleTabGate';

const DataEntryContent = dynamic(() => import('@/components/data-entry/DataEntryContent'), {
  loading: () => <DataEntryPageSkeleton />,
  ssr: false
});

const DataEntryPageSkeleton = () => (
  <div className="space-y-6">
    <Card>
      <CardHeader>
        <div className="flex justify-between items-center">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-8 w-8" />
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-4">
          <Skeleton className="h-10 w-40" />
          <Skeleton className="h-10 w-32" />
          <Skeleton className="h-10 w-32" />
        </div>
        <Skeleton className="h-4 w-full" />
      </CardContent>
    </Card>
    <div className="flex flex-row gap-6 items-start py-4 px-1">
      <Skeleton className="w-[350px] h-[550px] rounded-lg" />
    </div>
  </div>
);

export default function DataEntryPage() {
  const { loading } = useStudentData();

  if (loading) {
    return <AppLoadingSkeleton />;
  }

  return (
    <SingleTabGate
      scope="data-entry"
      title="Data Entry"
      description="Only one browser tab can record sessions at a time while One Tab at a Time is turned on. Close Data Entry in the other tab or switch to this tab to continue."
      showDashboardLink
    >
      <Suspense fallback={<DataEntryPageSkeleton />}>
        <DataEntryContent />
      </Suspense>
    </SingleTabGate>
  );
}
