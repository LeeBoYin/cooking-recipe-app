import { newId } from '@zhusha/core';
import { useLocation, useNavigate } from 'react-router';
import { useScreenReady } from '../../perf/marks.ts';
import { EmptyPick } from './EmptyPick.tsx';
import { withRecordOrder } from './model.ts';
import { openPhotoPicker, setPickedFiles } from './pickPhotos.ts';

// /record：選照片被取消後落在這裡（5a-0）。選好了就開一筆新的草稿
export function RecordEntry() {
  const navigate = useNavigate();
  useScreenReady('record', true);
  const { state } = useLocation() as { state: unknown };
  const leave = () => void (window.history.state?.idx > 0 ? navigate(-1) : navigate('/', { replace: true }));
  return (
    <EmptyPick
      menu={{ canSaveDraft: false, needConfirm: false, busy: false, onSaveDraft: leave, onDiscard: leave }}
      onBack={leave}
      onPick={() =>
        openPhotoPicker((files) => {
          setPickedFiles(files);
          void navigate(`/record/${newId()}`, { replace: true, state: withRecordOrder(state, 'photos') });
        })
      }
    />
  );
}
