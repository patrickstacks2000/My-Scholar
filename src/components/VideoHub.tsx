
import { useEffect, useState } from 'react';

export default function VideoHub() {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/video-hub')
      .then((res) => res.json())
      .then((data) => {
        setItems(data);
        setLoading(false);
      });
  }, []);

  if (loading) return <div>Loading...</div>;

  return (
    <div>
      {items.map((item) => (
        <div key={item.id} className="p-4 border rounded">
          <h3>{item.title}</h3>
        </div>
      ))}
    </div>
  );
}
