import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { MeetingsStackParamList } from '../navigation';
import {
  Card,
  Field,
  Icon,
  PrimaryButton,
  Screen,
  ScreenHeader,
  TextField,
  Toggle,
  useColors,
} from '../ui';

type Props = NativeStackScreenProps<MeetingsStackParamList, 'CreateMeeting'>;

/** New meeting (design import — Meetings #19): a schedule form with room settings. */
export const CreateMeetingScreen = ({ navigation }: Props): ReactNode => {
  const c = useColors('light');
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState('Weekly design review');
  const [waitingRoom, setWaitingRoom] = useState(true);
  const [record, setRecord] = useState(false);
  const [passcode, setPasscode] = useState(true);

  return (
    <Screen>
      <ScreenHeader title="New meeting" onBack={() => navigation.goBack()} closeIcon />
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingBottom: insets.bottom + 90,
          gap: 14,
        }}
      >
        <Field label="Title">
          <TextField value={title} onChangeText={setTitle} placeholder="Meeting title" />
        </Field>

        <View style={{ flexDirection: 'row', gap: 11 }}>
          <Field label="Date" style={{ flex: 1 }}>
            <FieldDisplay icon="calendar" value="Jun 14" />
          </Field>
          <Field label="Time" style={{ flex: 1 }}>
            <FieldDisplay icon="clock" value="10:00 AM" />
          </Field>
        </View>

        <Field label="Duration">
          <FieldDisplay icon="clock" value="30 minutes" />
        </Field>

        <Card style={{ paddingVertical: 2, paddingHorizontal: 16 }}>
          <SettingRow
            label="Waiting room"
            hint="Admit participants one by one"
            value={waitingRoom}
            onChange={setWaitingRoom}
            divider
          />
          <SettingRow
            label="Record automatically"
            hint="Save a cloud recording"
            value={record}
            onChange={setRecord}
            divider
          />
          <SettingRow
            label="Require passcode"
            hint="· 4821"
            hintTone="success"
            value={passcode}
            onChange={setPasscode}
          />
        </Card>
      </ScrollView>

      <View
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          paddingHorizontal: 20,
          paddingTop: 14,
          paddingBottom: insets.bottom + 14,
          backgroundColor: c.surface,
          borderTopWidth: 1,
          borderTopColor: c.border,
        }}
      >
        <PrimaryButton label="Create meeting" onPress={() => navigation.goBack()} />
      </View>
    </Screen>
  );
};

function FieldDisplay({ icon, value }: { icon: 'calendar' | 'clock'; value: string }): ReactNode {
  const c = useColors('light');
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
        backgroundColor: c.surface,
        borderColor: c.border,
        borderWidth: 1,
        borderRadius: 11,
        paddingVertical: 14,
        paddingHorizontal: 14,
      }}
    >
      <Icon name={icon} size={17} color={c.faint} strokeWidth={1.9} />
      <Text style={{ fontSize: 14, color: c.text }}>{value}</Text>
    </View>
  );
}

function SettingRow({
  label,
  hint,
  hintTone,
  value,
  onChange,
  divider = false,
}: {
  label: string;
  hint: string;
  hintTone?: 'success';
  value: boolean;
  onChange: (next: boolean) => void;
  divider?: boolean;
}): ReactNode {
  const c = useColors('light');
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 14,
        borderBottomWidth: divider ? 1 : 0,
        borderBottomColor: c.border,
      }}
    >
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text style={{ fontSize: 14, fontWeight: '700', color: c.text }}>{label}</Text>
        <Text
          style={{
            fontSize: 11.5,
            color: hintTone === 'success' ? c.success : c.muted,
            marginTop: 2,
            fontWeight: hintTone === 'success' ? '700' : '400',
          }}
        >
          {hint}
        </Text>
      </View>
      <Toggle value={value} onValueChange={onChange} />
    </View>
  );
}
