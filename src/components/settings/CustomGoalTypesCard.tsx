'use client';

import React, { Suspense, useMemo, useRef, useState } from 'react';
import { LazyBoundary, retryableLazy } from '@/components/ui/lazy-boundary';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Archive, ArchiveRestore, Copy, Download, Edit, PlusCircle, RefreshCw, Sliders, Trash2, Upload } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { useStudentData } from '@/hooks/use-student-data';
import { useToast } from '@/hooks/use-toast';
import {
  customGoalTypeUpdateChangesMeasure,
  customGoalTypeUpdateFields,
  exportCustomGoalTypesJson,
} from '@/lib/custom-goal-types';
import { useCustomGoalTypes } from '@/hooks/use-custom-goal-types';
import { captureTypeOf } from '@/lib/goal-constants';
import { CUSTOM_MEASURE_KIND_INFO, customTypeSummary } from '@/lib/goal-types/custom';
import { saveTextFile } from '@/lib/save-file';
import { plural } from '@/lib/helpers';
import type { CustomGoalType, Goal } from '@/lib/types';
import { Checkbox } from '@/components/ui/checkbox';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

const CustomGoalTypeModal = retryableLazy(() => import('@/components/modals/custom-goal-type-modal'));

export default function CustomGoalTypesCard() {
  const { currentUser } = useAuth();
  const { students, goalTemplates, updateStudentGoal, updateGoalTemplate } = useStudentData();
  const { toast } = useToast();
  const {
    customTypes,
    saveCustomType,
    duplicateCustomType,
    setCustomTypeArchived,
    deleteCustomType,
    importCustomTypes,
  } = useCustomGoalTypes(currentUser?.uid);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingType, setEditingType] = useState<CustomGoalType | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const usageById = useMemo(() => {
    const map = new Map<string, { goals: number; templates: number; outdatedGoals: number; outdatedTemplates: number }>();
    for (const ct of customTypes) {
      map.set(ct.id, { goals: 0, templates: 0, outdatedGoals: 0, outdatedTemplates: 0 });
    }
    const versionById = new Map(customTypes.map(ct => [ct.id, ct.version || 1]));
    for (const student of students) {
      for (const goal of student.goals || []) {
        if (captureTypeOf(goal) === 'CUSTOM' && goal.customType?.id) {
          const id = goal.customType.id;
          const entry = map.get(id) ?? { goals: 0, templates: 0, outdatedGoals: 0, outdatedTemplates: 0 };
          entry.goals++;
          const latestVersion = versionById.get(id);
          if (latestVersion && (goal.customType.version || 1) < latestVersion) {
            entry.outdatedGoals++;
          }
          map.set(id, entry);
        }
      }
    }
    for (const template of goalTemplates) {
      if (captureTypeOf(template) === 'CUSTOM' && template.customType?.id) {
        const id = template.customType.id;
        const entry = map.get(id) ?? { goals: 0, templates: 0, outdatedGoals: 0, outdatedTemplates: 0 };
        entry.templates++;
        const latestVersion = versionById.get(id);
        if (latestVersion && (template.customType.version || 1) < latestVersion) {
          entry.outdatedTemplates++;
        }
        map.set(id, entry);
      }
    }
    return map;
  }, [customTypes, students, goalTemplates]);

  const archivedCount = useMemo(() => customTypes.filter(t => t.isArchived).length, [customTypes]);
  const visibleTypes = useMemo(
    () => customTypes.filter(t => (showArchived ? true : !t.isArchived)),
    [customTypes, showArchived],
  );

  const handleOpenCreate = () => {
    setEditingType(null);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (ct: CustomGoalType) => {
    setEditingType(ct);
    setIsModalOpen(true);
  };

  const isOutdatedFor = (item: { type: string; dataCaptureType?: string; customType?: CustomGoalType }, ct: CustomGoalType) =>
    captureTypeOf(item as Goal) === 'CUSTOM' && item.customType?.id === ct.id && (item.customType.version || 1) < (ct.version || 1);

  // A pending update whose new version measures goals differently (kind, scale or direction): it waits for "I understand".
  const [pendingUpdate, setPendingUpdate] = useState<{ ct: CustomGoalType; changedCount: number } | null>(null);
  const [updateUnderstood, setUpdateUnderstood] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);

  const handleUpdateExistingToLatest = (ct: CustomGoalType) => {
    const outdated = [
      ...students.flatMap(s => (s.goals || []).filter(g => isOutdatedFor(g, ct))),
      ...goalTemplates.filter(t => isOutdatedFor(t, ct)),
    ];
    const changedCount = outdated.filter(item => customGoalTypeUpdateChangesMeasure(item, ct)).length;
    if (changedCount > 0) {
      setUpdateUnderstood(false);
      setPendingUpdate({ ct, changedCount });
      return;
    }
    void runUpdateToLatest(ct);
  };

  const runUpdateToLatest = async (ct: CustomGoalType) => {
    setIsUpdating(true);
    let updatedGoals = 0;
    let updatedTemplates = 0;
    let failed = 0;
    try {
      // Each change is worked out from the goal or template as it is stored when it is written (another change may
      // have landed since this list was shown). One that is already up to date (another tab updated it) is left as
      // it is: the updater returns null, nothing is written, and it isn't counted.
      for (const student of students) {
        for (const goal of student.goals || []) {
          if (!isOutdatedFor(goal, ct)) continue;
          let changed = false;
          const saved = await updateStudentGoal(
            student.id,
            goal.id,
            current => {
              changed = isOutdatedFor(current, ct);
              return changed ? customGoalTypeUpdateFields(current, ct) : null;
            },
            { quiet: true },
          );
          if (!saved) failed++;
          else if (changed) updatedGoals++;
        }
      }
      for (const template of goalTemplates) {
        if (!isOutdatedFor(template, ct)) continue;
        let changed = false;
        const saved = await updateGoalTemplate(
          template.id,
          current => {
            changed = isOutdatedFor(current, ct);
            return changed ? customGoalTypeUpdateFields(current, ct) : null;
          },
          { quiet: true },
        );
        if (!saved) failed++;
        else if (changed) updatedTemplates++;
      }
    } finally {
      setIsUpdating(false);
    }
    const done = `Updated ${plural(updatedGoals, 'student goal')} and ${plural(updatedTemplates, 'template')} to the latest version of “${ct.name}”.`;
    if (failed > 0) {
      toast({
        title: 'Some goals weren\'t updated',
        description: `${done} ${failed} couldn't be updated (removed meanwhile, or not saved). Try again.`,
        variant: 'destructive',
      });
    } else {
      toast({ title: 'Goals Updated', description: done });
    }
  };

  const handleExport = async () => {
    if (customTypes.length === 0) return;
    const json = exportCustomGoalTypesJson(customTypes);
    try {
      await saveTextFile('Tallymetrics-custom-goal-types.json', json);
    } catch {
      toast({ title: 'Export Failed', description: 'Could not save the custom goal types file on this device.', variant: 'destructive' });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const [text, { parseCustomGoalTypesImport }] = await Promise.all([
        file.text(),
        import('@/lib/custom-goal-types-import'),
      ]);
      const parsed = parseCustomGoalTypesImport(text);
      const { added, updated } = importCustomTypes(parsed);
      toast({
        title: 'Custom Goal Types Imported',
        description: `${plural(added, 'type')} added${updated ? `, ${plural(updated, 'type')} updated` : ''}.`,
      });
    } catch (err: any) {
      toast({
        title: 'Import Failed',
        description: err?.message || 'Could not read custom goal types from that file.',
        variant: 'destructive',
      });
    }
  };

  return (
    <Card id="custom-goal-types">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              <Sliders className="h-5 w-5 text-primary" />
              Custom Goal Types
            </CardTitle>
            <CardDescription>
              Build your own ways of measuring goals (rating scales, counters, timers, checklists, accuracy tallies, or yes/no questions). Each goal keeps a snapshot of its type, so editing a type later never alters past sessions.
            </CardDescription>
          </div>
          <Button type="button" onClick={handleOpenCreate}>
            <PlusCircle className="h-4 w-4 mr-1.5" />
            New Goal Type
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {archivedCount > 0 && (
          <div className="flex items-center justify-end gap-2">
            <Switch
              id="show-archived-custom-types"
              checked={showArchived}
              onCheckedChange={setShowArchived}
            />
            <Label htmlFor="show-archived-custom-types" className="text-xs text-muted-foreground cursor-pointer">
              Show archived ({archivedCount})
            </Label>
          </div>
        )}

        {visibleTypes.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border p-6 text-center space-y-2">
            <p className="text-sm font-medium">No custom goal types yet</p>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              Create a custom goal type when you want your own rating scale, checklist steps, counter, timer, or button labels in Data Entry and Reports.
            </p>
            <Button type="button" variant="outline" size="sm" onClick={handleOpenCreate}>
              <PlusCircle className="h-4 w-4 mr-1.5" />
              Create your first custom goal type
            </Button>
          </div>
        ) : (
          <div className="space-y-2">
            {visibleTypes.map((ct) => {
              const usage = usageById.get(ct.id) ?? { goals: 0, templates: 0, outdatedGoals: 0, outdatedTemplates: 0 };
              const totalUsed = usage.goals + usage.templates;
              const totalOutdated = usage.outdatedGoals + usage.outdatedTemplates;
              const kindInfo = CUSTOM_MEASURE_KIND_INFO[ct.kind];
              return (
                <div
                  key={ct.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3 bg-card"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div
                      className="h-9 w-9 rounded-lg flex items-center justify-center text-white font-bold text-sm shrink-0"
                      style={{ backgroundColor: ct.color }}
                      aria-hidden
                    >
                      {ct.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-sm">{ct.name}</span>
                        <Badge variant="secondary" className="text-[11px]">
                          {kindInfo.shortLabel}
                        </Badge>
                        {ct.isArchived && (
                          <Badge variant="outline" className="text-[11px] text-orange-600 border-orange-500">
                            Archived
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {customTypeSummary(ct)}
                        {' · '}
                        {totalUsed === 0
                          ? 'Not used by any goals yet'
                          : `Used by ${plural(usage.goals, 'student goal')} and ${plural(usage.templates, 'template')}`}
                      </p>
                      {ct.description && (
                        <p className="text-xs text-muted-foreground line-clamp-1">{ct.description}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {totalOutdated > 0 && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => handleUpdateExistingToLatest(ct)}
                        disabled={isUpdating}
                        title="Update existing goals and templates using this type to the latest version"
                      >
                        <RefreshCw className="h-3.5 w-3.5 mr-1" />
                        Update {totalOutdated} to latest
                      </Button>
                    )}
                    <Button type="button" variant="outline" size="sm" onClick={() => handleOpenEdit(ct)}>
                      <Edit className="h-3.5 w-3.5 mr-1" />
                      Edit
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const copy = duplicateCustomType(ct.id);
                        if (copy) toast({ title: 'Duplicated', description: `Created “${copy.name}”.` });
                      }}
                    >
                      <Copy className="h-3.5 w-3.5 mr-1" />
                      Duplicate
                    </Button>
                    {totalUsed > 0 || ct.isArchived ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setCustomTypeArchived(ct.id, !ct.isArchived)}
                      >
                        {ct.isArchived ? (
                          <><ArchiveRestore className="h-3.5 w-3.5 mr-1" />Restore</>
                        ) : (
                          <><Archive className="h-3.5 w-3.5 mr-1" />Archive</>
                        )}
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          deleteCustomType(ct.id);
                          toast({ title: 'Deleted', description: `Removed “${ct.name}”.` });
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5 mr-1" />
                        Delete
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-border">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleExport()}
            disabled={customTypes.length === 0}
          >
            <Download className="h-3.5 w-3.5 mr-1.5" />
            Export types (.json)
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5 mr-1.5" />
            Import types
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => void handleImportFile(e)}
          />
        </div>
      </CardContent>

      <AlertDialog open={!!pendingUpdate} onOpenChange={open => { if (!open) setPendingUpdate(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Past sessions will be read the new way</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingUpdate && (
                <>
                  The latest version of “{pendingUpdate.ct.name}” measures differently (its kind, scale or direction changed).
                  Updating {pendingUpdate.changedCount === 1 ? '1 goal or template' : `${pendingUpdate.changedCount} goals and templates`} means
                  their past sessions are read the new way, so past results can change or no longer show in charts and reports.
                  Each takes the type&apos;s direction. A target or baseline is kept only when the unit (including a rating scale) stays the same and it still fits; otherwise the target takes the type&apos;s default target or is cleared, and the baseline is cleared. If the direction flips, a baseline on the wrong side of the target is cleared too.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <label className="flex items-center gap-2 text-sm font-medium">
            <Checkbox checked={updateUnderstood} onCheckedChange={v => setUpdateUnderstood(v === true)} />
            I understand
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              type="button"
              disabled={!updateUnderstood || isUpdating}
              onClick={() => {
                const ct = pendingUpdate?.ct;
                setPendingUpdate(null);
                if (ct) void runUpdateToLatest(ct);
              }}
            >
              Update
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {isModalOpen && (
        <LazyBoundary label="The goal type editor" onDismiss={() => setIsModalOpen(false)}>
          <Suspense fallback={null}>
            <CustomGoalTypeModal
              isOpen={isModalOpen}
              onClose={() => setIsModalOpen(false)}
              initialType={editingType}
              saveCustomType={saveCustomType}
              onSave={(saved) => {
                toast({
                  title: editingType ? 'Goal Type Updated' : 'Goal Type Created',
                  description: `“${saved.name}” is ready to use in goal templates and student goals.`,
                });
              }}
            />
          </Suspense>
        </LazyBoundary>
      )}
    </Card>
  );
}
