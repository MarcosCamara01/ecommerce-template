"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { forwardRef, type ReactNode, useImperativeHandle, useState } from "react";
import { cn } from "@/lib/utils";
import type { ProductCategory } from "@/lib/db/drizzle/schema";
import { STRIPE_EUR_MAX_CHARGE_CENTS } from "@/lib/stripe/amount-limits";
import {
  CATALOG_PRODUCT_DESCRIPTION_MAX_LENGTH,
  CATALOG_PRODUCT_NAME_MAX_LENGTH,
} from "@/lib/catalog-sync/input-validation";

const PRODUCT_CATEGORIES: { value: ProductCategory; label: string }[] = [
  { value: "t-shirts", label: "T-Shirts" },
  { value: "pants", label: "Pants" },
  { value: "sweatshirts", label: "Sweatshirts" },
];

export type BasicInfoRef = {
  name: string;
  description: string;
  price: string;
  category: ProductCategory | "";
  reset: () => void;
};

interface BasicInfoInitialData {
  name?: string;
  description?: string;
  price?: number;
  category?: ProductCategory;
}

interface BasicInfoProps {
  errors?: Record<string, string[]>;
  initialData?: BasicInfoInitialData;
  onFieldChange?: (field: string) => void;
}

function readInitialBasicInfo(initialData?: BasicInfoInitialData) {
  return {
    name: initialData?.name || "",
    description: initialData?.description || "",
    price: initialData?.price?.toString() || "",
    category: (initialData?.category || "") as ProductCategory | "",
  };
}

function fieldAccessibility(id: string, fieldErrors?: string[]) {
  const hasError = Boolean(fieldErrors);
  return {
    "aria-invalid": hasError,
    "aria-describedby": hasError ? `${id}-error` : undefined,
  };
}

interface RequiredFieldProps {
  htmlFor: string;
  label: string;
  error?: string;
  children: ReactNode;
}

function RequiredField({ htmlFor, label, error, children }: RequiredFieldProps) {
  return (
    <div className="space-y-2">
      <Label htmlFor={htmlFor} className="text-sm font-medium">
        {label} <span className="text-err-fg">*</span>
      </Label>
      {children}
      {error && (
        <p id={`${htmlFor}-error`} className="text-sm font-medium text-err-fg">
          {error}
        </p>
      )}
    </div>
  );
}

export const BasicInfo = forwardRef<BasicInfoRef, BasicInfoProps>(
  ({ errors, initialData, onFieldChange }, ref) => {
    const defaults = readInitialBasicInfo(initialData);
    const [name, setName] = useState(defaults.name);
    const [description, setDescription] = useState(defaults.description);
    const [price, setPrice] = useState(defaults.price);
    const [category, setCategory] = useState<ProductCategory | "">(
      defaults.category,
    );

    useImperativeHandle(ref, () => ({
      name,
      description,
      price,
      category,
      reset: () => {
        const next = readInitialBasicInfo(initialData);
        setName(next.name);
        setDescription(next.description);
        setPrice(next.price);
        setCategory(next.category);
      },
    }));

    return (
      <div className="space-y-5">
        <RequiredField
          htmlFor="name"
          label="Product name"
          error={errors?.name?.[0]}
        >
          <Input
            id="name"
            maxLength={CATALOG_PRODUCT_NAME_MAX_LENGTH}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              onFieldChange?.("name");
            }}
            {...fieldAccessibility("name", errors?.name)}
            placeholder="Enter product name"
            className={cn("h-11", errors?.name && "border-err-line")}
          />
        </RequiredField>

        <RequiredField
          htmlFor="description"
          label="Description"
          error={errors?.description?.[0]}
        >
          <Textarea
            id="description"
            maxLength={CATALOG_PRODUCT_DESCRIPTION_MAX_LENGTH}
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              onFieldChange?.("description");
            }}
            {...fieldAccessibility("description", errors?.description)}
            placeholder="Describe your product in detail..."
            className={cn(
              "min-h-[120px] resize-none",
              errors?.description && "border-err-line",
            )}
          />
        </RequiredField>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
          <RequiredField
            htmlFor="price"
            label="Price (€)"
            error={errors?.price?.[0]}
          >
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted">
                €
              </span>
              <Input
                id="price"
                type="number"
                step="0.01"
                min="0.01"
                max={STRIPE_EUR_MAX_CHARGE_CENTS / 100}
                inputMode="decimal"
                value={price}
                onChange={(e) => {
                  setPrice(e.target.value);
                  onFieldChange?.("price");
                }}
                {...fieldAccessibility("price", errors?.price)}
                placeholder="0.00"
                className={cn("h-11 pl-8", errors?.price && "border-err-line")}
              />
            </div>
          </RequiredField>

          <RequiredField
            htmlFor="category"
            label="Category"
            error={errors?.category?.[0]}
          >
            <Select
              value={category}
              onValueChange={(v) => {
                setCategory(v as ProductCategory);
                onFieldChange?.("category");
              }}
            >
              <SelectTrigger
                id="category"
                {...fieldAccessibility("category", errors?.category)}
                className={cn("h-11", errors?.category && "border-err-line")}
              >
                <SelectValue placeholder="Select a category" />
              </SelectTrigger>
              <SelectContent>
                {PRODUCT_CATEGORIES.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </RequiredField>
        </div>
      </div>
    );
  },
);

BasicInfo.displayName = "BasicInfo";
