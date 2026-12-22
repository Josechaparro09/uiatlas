import * as TabsPrimitive from '@radix-ui/react-tabs';

export const Tabs = TabsPrimitive.Root;

export const TabsTrigger = ({ className, ...props }: any) => <TabsPrimitive.Trigger className={className} {...props} />;

export const Card = ({ className, ...props }: any) => <div className={className} {...props} />;
