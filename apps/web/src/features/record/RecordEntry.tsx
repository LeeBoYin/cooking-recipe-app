import { newId } from '@zhusha/core';
import { useLocation, useNavigate } from 'react-router';
import { EmptyPick } from './EmptyPick.tsx';
import { openPhotoPicker, setPickedFiles } from './pickPhotos.ts';

// /record：選照片被取消後落在這裡（5a-0）。選好了就開一筆新的草稿
export function RecordEntry() {
  const navigate = useNavigate();
  const { state } = useLocation() as { state: unknown };
  return (
    <EmptyPick
      onBack={() => void (window.history.state?.idx > 0 ? navigate(-1) : navigate('/', { replace: true }))}
      onPick={() =>
        openPhotoPicker((files) => {
          setPickedFiles(files);
          void navigate(`/record/${newId()}`, { replace: true, state });
        })
      }
    />
  );
}
