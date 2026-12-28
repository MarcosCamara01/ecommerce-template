"use client";

import { displayName } from "@/utils/product-name";
import { useState } from "react";

import { useThrottleFn } from "ahooks";

import { AddedSheet, type AddedItem } from "@/components/bag/AddedSheet";
import {
  bumpBag,
  holdBagCount,
  openBag,
  releaseBagCount,
} from "@/components/bag/bag-ui";
import { flyToBag } from "@/components/bag/fly-to-bag";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/loader";
import { useCartMutation } from "@/hooks/cart";
import { useHydrated } from "@/hooks/useHydrated";
import {
  type ProductSize,
  type ProductVariant,
  type ProductWithVariants,
} from "@/lib/db/drizzle/schema";
import { cn } from "@/lib/utils";
import { formatPriceFromEuros } from "@/utils/formatters";

const DESKTOP = "(min-width: 1024px)";

interface AddToCartProps {
  product: ProductWithVariants;
  selectedVariant: ProductVariant;
  size: ProductSize | undefined;
  /** The photo that flies to the bag pill on desktop. */
  flySource: () => HTMLElement | null;
  /** Short label ("Add to bag") for cards. */
  compact?: boolean;
  className?: string;
}

function getAddToCartLabel(options: {
  soldOut: boolean;
  added: boolean;
  compact: boolean;
  size: ProductSize | undefined;
  price: string;
}): string {
  if (options.soldOut) return "Sold out";
  if (options.added) return options.compact ? "Added ✓" : "Added ✓ — view bag";
  return options.compact
    ? "Add to bag"
    : `Add ${options.size ?? ""} to bag — ${options.price}`;
}

function landOnDesktop(
  source: HTMLElement | null,
  line: { name: string; color: string; size: ProductSize },
  setLanding: (value: boolean) => void,
  setAdded: (value: boolean) => void,
) {
  setLanding(true);
  void flyToBag(source).then((flew) => {
    bumpBag();
    setLanding(false);
    setAdded(true);
    window.setTimeout(() => openBag(line), flew ? 160 : 0);
  });
}

/**
 * Add to bag. Desktop: the photo flies to the Bag pill (600ms), the counter
 * bumps, then the drawer opens. Phones: the "Added" panel rises instead.
 * Each new size or colour starts a fresh "Add" (keyed by the parent).
 */
export function AddToCart({
  product,
  selectedVariant,
  size,
  flySource,
  compact = false,
  className,
}: AddToCartProps) {
  const { add: addToCart, isAdding } = useCartMutation();
  const isHydrated = useHydrated();
  const [added, setAdded] = useState(false);
  // The request ends before the photo flies: the button stays busy until it
  // lands, so it never reads "Add" again mid-flight.
  const [landing, setLanding] = useState(false);
  const busy = isAdding || landing;
  const [sheetItem, setSheetItem] = useState<AddedItem | null>(null);

  const handleSuccess = (selectedSize: ProductSize) => {
    const line = {
      name: displayName(product.name),
      color: selectedVariant.color,
      size: selectedSize,
    };
    if (window.matchMedia(DESKTOP).matches) {
      landOnDesktop(flySource(), line, setLanding, setAdded);
      return;
    }
    setSheetItem({
      ...line,
      price: product.price,
      image: selectedVariant.images[0],
    });
  };

  const { run: throttledAddToCart } = useThrottleFn(
    () => {
      if (!size) return;
      // Phones have no flight: there the count changes at the tap.
      if (window.matchMedia(DESKTOP).matches) holdBagCount();
      addToCart(
        { size, variantId: selectedVariant.id },
        {
          onSuccess: () => handleSuccess(size),
          onError: releaseBagCount,
        },
      );
    },
    { wait: 300 },
  );

  const price = formatPriceFromEuros(product.price);
  const soldOut = selectedVariant.sizes.length === 0;
  const label = getAddToCartLabel({ soldOut, added, compact, size, price });

  const handleClick = () => {
    if (busy) return;
    if (added) openBag();
    else throttledAddToCart();
  };

  return (
    <>
      <Button
        type="button"
        size={compact ? "xs" : "lg"}
        disabled={!isHydrated || soldOut}
        // Busy rather than disabled while the request runs: a disabled
        // button drops keyboard focus to the top of the page.
        aria-busy={busy || undefined}
        aria-disabled={busy || undefined}
        onClick={handleClick}
        className={cn("w-full", className)}
      >
        {busy ? (
          <>
            <Spinner className="busy-in motion-reduce:animate-none" />
            Adding…
          </>
        ) : (
          label
        )}
      </Button>
      <AddedSheet item={sheetItem} onClose={() => setSheetItem(null)} />
    </>
  );
}
