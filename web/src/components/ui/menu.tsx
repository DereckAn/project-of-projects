import * as React from "react"
import * as MenuPrimitive from "@ui-sdk/react/menu"
import { CheckIcon } from "@phosphor-icons/react"
import { cn } from "cn"

const { Menu, MenuTrigger, MenuRadioGroup } = MenuPrimitive

function MenuContent({ className, ...props }: React.ComponentProps<typeof MenuPrimitive.MenuContent>) {
  return (
    <MenuPrimitive.MenuContent
      align="start"
      sideOffset={4}
      collisionPadding={8}
      className={cn(
        "z-50 max-h-[min(20rem,var(--available-height))] min-w-(--anchor-width) max-w-72 overflow-y-auto overscroll-contain rounded-[18px] bg-popover p-1 text-sm text-popover-foreground shadow-lg ring-1 ring-border outline-none [scrollbar-width:thin] data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95",
        className
      )}
      {...props}
    />
  )
}

const itemClass =
  "relative flex min-h-8 cursor-default items-center gap-2 rounded-[14px] py-1.5 pr-8 pl-2 outline-none select-none data-highlighted:bg-accent"

/** The check mark of a chosen item. */
function Check() {
  return (
    <MenuPrimitive.MenuItemIndicator className="absolute right-2">
      <CheckIcon className="size-4" aria-hidden />
    </MenuPrimitive.MenuItemIndicator>
  )
}

function MenuCheckboxItem({ className, children, ...props }: React.ComponentProps<typeof MenuPrimitive.MenuCheckboxItem>) {
  return (
    <MenuPrimitive.MenuCheckboxItem className={cn(itemClass, className)} {...props}>
      <>
        {children as React.ReactNode}
        <Check />
      </>
    </MenuPrimitive.MenuCheckboxItem>
  )
}

/** Choosing one closes the menu. */
function MenuRadioItem({ className, children, ...props }: React.ComponentProps<typeof MenuPrimitive.MenuRadioItem>) {
  return (
    <MenuPrimitive.MenuRadioItem closeOnSelect className={cn(itemClass, className)} {...props}>
      <>
        {children as React.ReactNode}
        <Check />
      </>
    </MenuPrimitive.MenuRadioItem>
  )
}

export { Menu, MenuTrigger, MenuContent, MenuCheckboxItem, MenuRadioGroup, MenuRadioItem }
