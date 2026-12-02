import { newId } from '@zhusha/core';
import { useNavigate } from 'react-router';
import { EmptyPick } from './EmptyPick.tsx';
import { openPhotoPicker, setPickedFiles } from './pickPhotos.ts';

// /record：選照片被取消後落在這裡（5a-0）。選好了就開一筆新的草稿
export function RecordEntry() {
  const navigate = useNavigate();
  return (
    <EmptyPick
      onBack={() => void navigate('/', { replace: true })}
      onPick={() =>
        openPhotoPicker((files) => {
          setPickedFiles(files);
          void navigate(`/record/${newId()}`, { replace: true });
        })
      }
    />
  );
}
