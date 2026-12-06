import { useState } from "react";

export default function ProductImage({ product, className = "" }) {
  const [imageFailed, setImageFailed] = useState(false);

  const imageType = product?.image_type || "image/png";

  const imageSrc = product?.image
    ? `data:${imageType};base64,${product.image}`
    : "";

  const initial = product?.name?.trim().charAt(0).toUpperCase() || "?";

  return (
    <div className={`relative overflow-hidden ${className}`}>
      {imageSrc && !imageFailed ? (
        <img
          src={imageSrc}
          alt={product?.name || "Product"}
          loading="lazy"
          onLoad={() => console.log("IMAGE BERHASIL DIMUAT")}
          onError={() => {
            console.error("IMAGE GAGAL DIMUAT", product?.name);
            setImageFailed(true);
          }}
          className="h-full w-full object-contain"
        />
      ) : (
        <span className="flex h-full w-full items-center justify-center font-display text-7xl text-emerald-900/20">
          {initial}
        </span>
      )}
    </div>
  );
}
