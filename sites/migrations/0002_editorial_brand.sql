UPDATE quotes
SET author = '누군가의 한 문장 편집부'
WHERE user_id IS NULL AND author = '하루한문장 편집부';
